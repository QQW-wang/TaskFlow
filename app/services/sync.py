"""One atomic per-account exchange. Local database IDs never cross the wire."""
from datetime import datetime, timezone
from hashlib import sha256
import json
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, Field, ValidationError, model_validator
from sqlalchemy import select, update

from app.schemas.project import ProjectInput
from app.models import FocusSession, Project, Suggestion, Task
from app.models.sync import new_id, successor
from app.schemas.task import TaskCreate, TaskRead, TaskStatus

UID = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
MODELS = {"project": Project, "task": Task, "focus": FocusSession}


class SharedTask(TaskCreate):
    project: UID | None
    previous_status: TaskStatus
    created_at: AwareDatetime
    completed_at: AwareDatetime | None
    deleted_at: AwareDatetime | None
    next_created: bool = False

    @model_validator(mode="after")
    def check_dates(self):
        if self.schedule and (
            (self.schedule.start and not self.planned_date)
            or (self.schedule.alerts and self.reminder_minutes is None)
        ):
            raise ValueError("请检查日程和提醒")
        if self.reminder_minutes is not None and not self.due_date:
            raise ValueError("提醒需要截止时间")
        if self.repeat_rule and not (self.due_date or self.planned_date):
            raise ValueError("重复任务需要日期")
        return self


class SharedFocus(BaseModel):
    minutes: int = Field(ge=1, le=1440)
    finished_at: AwareDatetime
    task: UID | None


class Change(BaseModel):
    kind: Literal["project", "task", "focus"]
    uid: UID
    base: Digest | None
    value: dict | None


class Exchange(BaseModel):
    capabilities: bool = False
    changes: list[Change] = Field(max_length=20000)
    choices: dict[Digest, Literal["phone", "pc"]] = Field(default_factory=dict)
    cursor: Digest | None = None


def digest(data):
    return sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def utc(t):
    if t.tzinfo is None:
        return t.replace(tzinfo=timezone.utc)
    return t.astimezone(timezone.utc)


def decode(change):
    if change.value is None:
        return None
    schema = {"task": SharedTask, "project": ProjectInput, "focus": SharedFocus}[
        change.kind
    ]
    try:
        data = schema.model_validate(change.value).model_dump(exclude={"project_id"})
    except ValidationError:
        raise HTTPException(422, "请检查任务、项目或专注记录的格式和长度") from None
    return {k: utc(v) if isinstance(v, datetime) else v for k, v in data.items()}


async def snapshot(db, owner):
    rows, values, ids = {}, {}, {}
    for kind, model in MODELS.items():
        records = await db.scalars(
            select(model)
            .where(model.owner_id == owner)
            .order_by(model.id)
            .with_for_update()
        )
        for row in records:
            if not row.sync_id:
                row.sync_id = new_id()
            key = (kind, row.sync_id)
            ids[kind, row.id] = row.sync_id
            rows[key] = row
            if kind == "project":
                value = {"name": row.name, "color": row.color}
            elif kind == "task":
                value = TaskRead.model_validate(row).model_dump(
                    mode="json", exclude={"id", "owner_id", "updated_at", "project_id"}
                )
                # Preserve existing 2.5 revisions until a schedule is actually added.
                if value["schedule"] is None:
                    del value["schedule"]
                value.update(
                    project=ids.get(("project", row.project_id)),
                    next_created=row.next_created,
                )
            else:
                value = {
                    "minutes": row.minutes,
                    "task": ids.get(("task", row.task_id)),
                    "finished_at": utc(row.finished_at)
                    .isoformat()
                    .replace("+00:00", "Z"),
                }
            values[key] = value
    return rows, values


def plan(exchange, values):
    writes, conflicts, seen = {}, [], set()
    names = {uid: v["name"] for (kind, uid), v in values.items() if kind == "project"}
    local_names = {
        c.uid: c.value.get("name")
        for c in exchange.changes
        if c.kind == "project" and c.value
    }

    def preview(value, phone=False):
        if value and value.get("project"):
            uid = value["project"]
            name = local_names.get(uid) if phone else None
            return dict(value, project=name or names.get(uid, "原项目已移除"))
        return value

    for change in exchange.changes:
        key = (change.kind, change.uid)
        if key in seen:
            raise HTTPException(422, "记录重复")
        seen.add(key)
        data = decode(change)
        remote = values.get(key)
        revision = digest(remote) if remote is not None else None
        if revision != change.base:
            # A lost response may cause an identical upload. Compare normalized data.
            current = decode(change.model_copy(update={"value": remote}))
            if data == current:
                continue
            ticket = digest([key, change.base, change.value, revision])
            choice = exchange.choices.get(ticket)
            if choice == "pc":
                continue
            if choice != "phone":
                # Compare canonical values before replacing project IDs with display names.
                ordinary = (
                    change.kind == "task"
                    and data is not None
                    and current is not None
                    and not data["deleted_at"]
                    and not current["deleted_at"]
                    and all(
                        data[k] == current[k]
                        for k in data
                        if k not in {"title", "description", "priority", "tags"}
                    )
                )
                conflicts.append(
                    dict(
                        ordinary=ordinary,
                        ticket=ticket,
                        kind=change.kind,
                        phone=preview(change.value, True),
                        pc=preview(remote),
                    )
                )
                continue
        if data is not None or remote is not None:
            writes[key] = data
    return writes, conflicts


async def apply(db, owner, rows, writes):
    # Free names before a rename swap. Same-name projects from two devices stay distinct.
    names = set()
    removed = set()
    for key, row in rows.items():
        if key[0] == "project":
            if key in writes:
                row.name = new_id()
            else:
                names.add(row.name)
        if key in writes and writes[key] is None:
            removed.add(key)
    await db.flush()

    def target(kind, uid):
        key = (kind, uid)
        return rows[key].id if key in rows and key not in removed else None

    for kind, model in MODELS.items():
        for key, data in writes.items():
            if key[0] != kind or data is None:
                continue
            if kind == "project":
                name = data["name"]
                n = 1
                while data["name"] in names:
                    suffix = f"（手机{n}）"
                    data["name"] = name[: 50 - len(suffix)] + suffix
                    n += 1
                names.add(data["name"])
            elif kind == "task":
                data["project_id"] = target("project", data.pop("project"))
            else:
                data["task_id"] = target("task", data.pop("task"))
            if key not in rows:
                rows[key] = model(owner_id=owner, sync_id=key[1])
                db.add(rows[key])
            for field, value in data.items():
                setattr(rows[key], field, value)
        await db.flush()

    # A conflict can keep the uncompleted parent and the other device's next occurrence.
    # Completing that parent later must not insert a second occurrence.
    for key, row in rows.items():
        if (
            key[0] == "task"
            and not row.next_created
            and ("task", successor(key[1])) in rows
            and ("task", successor(key[1])) not in removed
        ):
            row.next_created = True

    # Detach references even on SQLite installations without FK enforcement.
    for kind in ("focus", "task", "project"):
        for key in removed:
            if key[0] != kind:
                continue
            row = rows[key]
            if kind == "task":
                await db.execute(
                    update(FocusSession)
                    .where(
                        FocusSession.owner_id == owner, FocusSession.task_id == row.id
                    )
                    .values(task_id=None)
                )
                await db.execute(
                    update(Suggestion)
                    .where(Suggestion.owner_id == owner, Suggestion.task_id == row.id)
                    .values(task_id=None, draft={}, source="")
                )
            elif kind == "project":
                await db.execute(
                    update(Task)
                    .where(Task.owner_id == owner, Task.project_id == row.id)
                    .values(project_id=None)
                )
            await db.delete(row)
        await db.flush()


async def exchange_workspace(db, link, exchange):
    rows, values = await snapshot(db, link.owner_id)
    writes, conflicts = plan(exchange, values)
    if conflicts:
        # Nothing is committed on this path. Return every current ticket so
        # a client can retain choices that are still valid for the next retry.
        if exchange.choices:
            _, conflicts = plan(exchange.model_copy(update={"choices": {}}), values)
        return {"conflicts": conflicts}
    if writes:
        if any(key in rows for key in writes):
            from app.services.backups import protect

            await protect(db, link.owner_id, "sync", values)
        await apply(db, link.owner_id, rows, writes)
        link.version += 1
        _, values = await snapshot(db, link.owner_id)
    records = [
        dict(kind=k, uid=u, revision=digest(v), value=v) for (k, u), v in values.items()
    ]
    cursor = digest([(r["kind"], r["uid"], r["revision"]) for r in records])
    if not exchange.changes and cursor == exchange.cursor:
        return {"unchanged": True}
    return {"records": records, "cursor": cursor}
