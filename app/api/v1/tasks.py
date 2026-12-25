"""任务 CRUD、筛选、分页与统计。"""

import math
from calendar import monthrange
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, DbSession
from app.api.v1.workspace import owned_project
from app.models import FocusSession, Suggestion
from app.models.sync import new_id, successor
from app.services.backups import protect
from sqlalchemy import update
from app.models.task import Task, TaskPriority, TaskStatus
from app.schemas.task import (
    TaskCreate,
    TaskList,
    TaskRead,
    TaskStats,
    TaskUpdate,
)

router = APIRouter(prefix="/tasks", tags=["任务"])


async def _get_owned_task(
    task_id: int,
    owner_id: int,
    db: AsyncSession,
    trash: bool = False,
) -> Task:
    """只允许操作自己的任务；不存在与无权限都返回 404。"""
    task = await db.scalar(
        select(Task)
        .where(Task.id == task_id, Task.owner_id == owner_id)
        .with_for_update()
    )
    if task is None or bool(task.deleted_at) != trash:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="任务不存在",
        )
    return task


@router.get("", response_model=TaskList, summary="任务列表（筛选 + 分页）")
async def list_tasks(
    db: DbSession,
    current_user: CurrentUser,
    task_status: TaskStatus | None = Query(default=None, alias="status"),
    priority: TaskPriority | None = None,
    trash: bool = False,
    project_id: int | None = None,
    keyword: str | None = Query(default=None, max_length=100),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
) -> TaskList:
    filters = [
        Task.owner_id == current_user.id,
        Task.deleted_at.is_not(None) if trash else Task.deleted_at.is_(None),
    ]
    if priority:
        filters.append(Task.priority == priority.value)
    if project_id is not None:
        filters.append(Task.project_id == project_id)

    if task_status is not None:
        filters.append(Task.status == task_status.value)

    if keyword:
        keyword = keyword.strip()
        if keyword:
            pattern = f"%{keyword}%"
            filters.append(
                or_(
                    Task.title.ilike(pattern),
                    Task.description.ilike(pattern),
                )
            )

    total = int(await db.scalar(select(func.count(Task.id)).where(*filters)) or 0)
    pages = math.ceil(total / page_size) if total else 0

    statement = (
        select(Task)
        .where(*filters)
        .order_by(Task.created_at.desc(), Task.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = list((await db.scalars(statement)).all())

    return TaskList(
        items=[TaskRead.model_validate(item) for item in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/stats", response_model=TaskStats, summary="任务统计")
async def task_stats(db: DbSession, current_user: CurrentUser) -> TaskStats:
    rows = (
        await db.execute(
            select(Task.status, func.count(Task.id))
            .where(Task.owner_id == current_user.id, Task.deleted_at.is_(None))
            .group_by(Task.status)
        )
    ).all()

    counts = {item.value: 0 for item in TaskStatus}
    for status_value, count in rows:
        counts[status_value] = int(count)

    total = sum(counts.values())
    done = counts[TaskStatus.DONE.value]
    return TaskStats(
        total=total,
        todo=counts[TaskStatus.TODO.value],
        in_progress=counts[TaskStatus.IN_PROGRESS.value],
        done=done,
        completion_rate=round(done / total * 100, 1) if total else 0.0,
    )


def advance(value, rule):
    if not value:
        return None
    if rule == "monthly":
        year = value.year + (value.month == 12)
        month = value.month % 12 + 1
        return value.replace(
            year=year, month=month, day=min(value.day, monthrange(year, month)[1])
        )
    return value + timedelta(days=7 if rule == "weekly" else 1)


async def apply_changes(db, task, data):
    if data.get("project_id") is not None:
        await owned_project(db, task.owner_id, data["project_id"])
    if data.get("due_date"):
        data["due_date"] = data["due_date"].astimezone(timezone.utc)
    previous = task.status or "todo"
    for key, value in data.items():
        setattr(task, key, value)
    if task.schedule:
        task.schedule = dict(
            task.schedule,
            start=task.schedule["start"] if task.planned_date else None,
            alerts=task.schedule["alerts"] if task.reminder_minutes is not None else [],
        )
    if task.reminder_minutes is not None and not task.due_date:
        raise HTTPException(422, "提醒需要截止时间")
    if task.repeat_rule and not (task.due_date or task.planned_date):
        raise HTTPException(422, "重复任务需要计划日期或截止时间")
    if previous == task.status:
        return
    if task.status != "done":
        task.completed_at = None
        return
    task.previous_status = previous
    task.completed_at = datetime.now(timezone.utc)
    if task.repeat_rule and not task.next_created:
        task.next_created = True
        try:
            planned = advance(task.planned_date, task.repeat_rule)
            due = advance(task.due_date, task.repeat_rule)
        except (ValueError, OverflowError):
            raise HTTPException(422, "重复日期超出范围") from None
        task.sync_id = task.sync_id or new_id()
        db.add(
            Task(
                sync_id=successor(task.sync_id),
                owner_id=task.owner_id,
                title=task.title,
                description=task.description,
                project_id=task.project_id,
                tags=task.tags,
                priority=task.priority,
                reminder_minutes=task.reminder_minutes,
                schedule=task.schedule,
                repeat_rule=task.repeat_rule,
                planned_date=planned,
                due_date=due,
                subtasks=[dict(item, done=False) for item in task.subtasks],
            )
        )


@router.post(
    "",
    response_model=TaskRead,
    status_code=status.HTTP_201_CREATED,
    summary="创建任务",
)
async def create_task(
    payload: TaskCreate,
    db: DbSession,
    current_user: CurrentUser,
) -> Task:
    data = payload.model_dump()
    data["status"] = payload.status.value
    data["priority"] = payload.priority.value

    task = Task(owner_id=current_user.id)
    await apply_changes(db, task, data)
    db.add(task)
    await db.commit()
    await db.refresh(task)
    return task


@router.get("/{task_id}", response_model=TaskRead, summary="任务详情")
async def get_task(
    task_id: int,
    db: DbSession,
    current_user: CurrentUser,
) -> Task:
    return await _get_owned_task(task_id, current_user.id, db)


@router.patch("/{task_id}", response_model=TaskRead, summary="更新任务")
async def update_task(
    task_id: int,
    payload: TaskUpdate,
    db: DbSession,
    current_user: CurrentUser,
) -> Task:
    task = await _get_owned_task(task_id, current_user.id, db)
    data = payload.model_dump(exclude_unset=True)

    # title / status / priority 在数据库里非空，显式传 null 时给出清晰错误。
    for field_name in ("title", "status", "priority"):
        if field_name in data and data[field_name] is None:
            raise HTTPException(
                status_code=422,
                detail=f"{field_name} 不能为 null",
            )

    if "status" in data:
        data["status"] = payload.status.value  # type: ignore[union-attr]
    if "priority" in data:
        data["priority"] = payload.priority.value  # type: ignore[union-attr]

    await apply_changes(db, task, data)

    await db.commit()
    await db.refresh(task)
    return task


@router.delete(
    "/{task_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="删除任务",
)
async def delete_task(
    task_id: int,
    db: DbSession,
    current_user: CurrentUser,
) -> Response:
    task = await _get_owned_task(task_id, current_user.id, db)
    task.deleted_at = datetime.now(timezone.utc)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{task_id}/restore", response_model=TaskRead)
async def restore(task_id: int, db: DbSession, current_user: CurrentUser):
    task = await _get_owned_task(task_id, current_user.id, db, trash=True)
    task.deleted_at = None
    await db.commit()
    await db.refresh(task)
    return task


@router.delete("/{task_id}/purge", status_code=204)
async def purge(task_id: int, db: DbSession, current_user: CurrentUser):
    task = await _get_owned_task(task_id, current_user.id, db, trash=True)
    await protect(db, current_user.id, "purge")
    await db.execute(
        update(FocusSession)
        .where(
            FocusSession.task_id == task.id, FocusSession.owner_id == current_user.id
        )
        .values(task_id=None)
    )
    await db.execute(
        update(Suggestion)
        .where(Suggestion.task_id == task.id, Suggestion.owner_id == current_user.id)
        .values(task_id=None, draft={}, source="")
    )
    await db.delete(task)
    await db.commit()
