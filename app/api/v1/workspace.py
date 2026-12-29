"""用户的项目和专注记录。"""
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.api.deps import CurrentUser, DbSession
from app.models import FocusSession, Project, Task
from app.schemas.project import ProjectInput
from app.services.backups import protect

router = APIRouter(tags=["工作空间"])


class ProjectRead(ProjectInput):
    model_config = ConfigDict(from_attributes=True)
    id: int


async def owned_project(db, owner, project_id):
    project = await db.get(Project, project_id)
    if not project or project.owner_id != owner:
        raise HTTPException(404, "项目不存在")
    return project


async def save_project(db, project):
    db.add(project)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "项目名已存在") from None
    return project


@router.get("/projects", response_model=list[ProjectRead])
async def projects(db: DbSession, user: CurrentUser):
    return (
        await db.scalars(
            select(Project).where(Project.owner_id == user.id).order_by(Project.id)
        )
    ).all()


@router.post("/projects", response_model=ProjectRead, status_code=201)
async def create_project(data: ProjectInput, db: DbSession, user: CurrentUser):
    return await save_project(db, Project(owner_id=user.id, **data.model_dump()))


@router.put("/projects/{project_id}", response_model=ProjectRead)
async def rename_project(
    project_id: int, data: ProjectInput, db: DbSession, user: CurrentUser
):
    project = await owned_project(db, user.id, project_id)
    project.name, project.color = data.name, data.color
    return await save_project(db, project)


@router.delete("/projects/{project_id}", status_code=204)
async def remove_project(project_id: int, db: DbSession, user: CurrentUser):
    project = await owned_project(db, user.id, project_id)
    await protect(db, user.id, "project")
    await db.execute(
        update(Task)
        .where(Task.project_id == project_id, Task.owner_id == user.id)
        .values(project_id=None)
    )
    await db.delete(project)
    await db.commit()


class FocusInput(BaseModel):
    task_id: int | None = None
    minutes: int = Field(ge=1, le=120)


class FocusCreate(FocusInput):
    session_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


class FocusRead(FocusInput):
    model_config = ConfigDict(from_attributes=True)
    minutes: int = Field(ge=1, le=1440)
    id: int
    finished_at: datetime

    @field_validator("finished_at")
    @classmethod
    def as_utc(cls, value):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


@router.get("/focus", response_model=list[FocusRead])
async def history(db: DbSession, user: CurrentUser):
    return (
        await db.scalars(
            select(FocusSession)
            .where(FocusSession.owner_id == user.id)
            .order_by(FocusSession.id.desc())
        )
    ).all()


@router.post("/focus", response_model=FocusRead, status_code=201)
async def record(data: FocusCreate, db: DbSession, user: CurrentUser):
    owner = user.id

    async def previous():
        row = await db.scalar(
            select(FocusSession).where(
                FocusSession.owner_id == owner, FocusSession.sync_id == data.session_id
            )
        )
        if row and (row.minutes != data.minutes or row.task_id != data.task_id):
            raise HTTPException(409, "这次专注的记录已变化，请核对统计")
        return row

    if data.session_id and (saved := await previous()):
        return saved
    if data.task_id is not None:
        task = await db.get(Task, data.task_id)
        if not task or task.owner_id != user.id or task.deleted_at:
            raise HTTPException(404, "任务不存在")
    session = FocusSession(owner_id=owner, minutes=data.minutes, task_id=data.task_id)
    if data.session_id:
        session.sync_id = data.session_id
    db.add(session)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        if data.session_id and (saved := await previous()):
            return saved
        raise
    await db.refresh(session)
    return session
