"""TaskFlow inbox. The Windows credential may only obtain filters and submit events."""
from datetime import date, datetime, timezone, timedelta
from hashlib import sha256
import json
import secrets
import os
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, AwareDatetime, Field, StringConstraints
from sqlalchemy import func, delete, select, update
from sqlalchemy.exc import IntegrityError

from app.api.deps import CurrentUser, DbSession
from app.models import QQLink, Suggestion, Task, User
from app.models.inbox import QQDevice
from app.services.qq import category, extract, split_drafts, CHINA

router = APIRouter(prefix="/qq", tags=["QQ 智能收件箱"])
devices = APIRouter(prefix="/qq", tags=["设备同步"])
Kind = Literal["windows", "android"]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]


class Preferences(BaseModel):
    sources: list[Name] = Field(default_factory=list, max_length=50)
    mode: Literal["review", "smart"] = "review"


class Event(BaseModel):
    source: Name
    text: str = Field(min_length=1, max_length=2000)
    received_at: AwareDatetime


class Decision(BaseModel):
    action: Literal["accept", "ignore"]
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ] | None = None
    priority: Literal["low", "medium", "high"] | None = None
    due_date: AwareDatetime | None = None
    planned_date: date | None = None
    reminder_minutes: int | None = Field(None, strict=True, ge=0, le=10080)
    repeat_rule: Literal["daily", "weekly"] | None = None


def digest(value: str):
    return sha256(value.encode()).hexdigest()


async def config(db, owner):
    link = await db.get(QQLink, owner)
    now = int(time.time())
    records = await db.scalars(
        select(QQDevice).where(QQDevice.owner_id == owner, QQDevice.expires > now)
    )
    return {
        "sources": link.sources if link else [],
        "mode": link.mode if link else "review",
        "mobile": bool(os.getenv("TF_MOBILE_PIN")),
        "devices": {d.kind: {"seen": d.seen, "expires": d.expires} for d in records},
    }


@router.get("/settings")
async def settings(db: DbSession, user: CurrentUser):
    return await config(db, user.id)


@router.put("/settings")
async def save(data: Preferences, db: DbSession, user: CurrentUser):
    link = await db.get(QQLink, user.id) or QQLink(owner_id=user.id)
    link.mode = data.mode
    link.sources = list(dict.fromkeys(data.sources))
    if not link.sources:
        await db.execute(delete(QQDevice).where(QQDevice.owner_id == user.id))
    db.add(link)
    await db.commit()
    return await config(db, user.id)


@router.post("/pair")
async def pair(db: DbSession, user: CurrentUser, kind: Kind = "windows"):
    link = await db.get(QQLink, user.id)
    if not link or not link.sources:
        raise HTTPException(409, "请先保存至少一个允许的聊天名称")
    token = secrets.token_urlsafe(32)
    record = await db.get(QQDevice, (user.id, kind)) or QQDevice(
        owner_id=user.id, kind=kind
    )
    record.secret_hash = digest(token)
    record.expires = int(time.time()) + 30 * 86400
    record.seen = None
    if kind == "android":
        if not os.getenv("TF_MOBILE_PIN"):
            raise HTTPException(409, "请使用 start-phone.cmd 开启局域网同步")
        token = "|".join(
            ("tf1", os.environ["TF_MOBILE_IP"], os.environ["TF_MOBILE_PIN"], token)
        )
    db.add(record)
    await db.commit()
    return {"token": token}


@router.delete("/pair", status_code=204)
async def unpair(db: DbSession, user: CurrentUser, kind: Kind = "windows"):
    await db.execute(
        delete(QQDevice).where(QQDevice.owner_id == user.id, QQDevice.kind == kind)
    )
    await db.commit()


async def authenticate(
    request: Request,
    db: DbSession,
    x_taskflow_device: Annotated[str, Header(max_length=100)],
):
    record = await db.scalar(
        select(QQDevice)
        .join(User, QQDevice.owner_id == User.id)
        .where(
            QQDevice.secret_hash == digest(x_taskflow_device),
            QQDevice.expires > int(time.time()),
            User.is_active.is_(True),
        )
    )
    if not record or (
        getattr(request.app.state, "mobile", False) and record.kind != "android"
    ):
        raise HTTPException(401, "设备未连接或密钥已失效")
    return record


Device = Annotated[QQDevice, Depends(authenticate)]


@devices.post("/heartbeat")
async def heartbeat(link: Device, db: DbSession):
    link.seen = int(time.time())
    user = await db.get(User, link.owner_id)
    await db.commit()
    prefs = await db.get(QQLink, link.owner_id)
    return {"sources": prefs.sources, "account": user.username, "kind": link.kind}


def make_task(row):
    draft = row.draft
    return Task(
        owner_id=row.owner_id,
        title=draft["title"],
        priority=draft["priority"],
        planned_date=datetime.fromisoformat(draft["planned_date"]).date()
        if draft["planned_date"]
        else None,
        due_date=datetime.fromisoformat(draft["due_date"]).astimezone(timezone.utc)
        if draft["due_date"]
        else None,
        reminder_minutes=draft.get("reminder_minutes"),
        tags=[tag for tag in ("QQ", category(draft["title"])) if tag],
        repeat_rule=draft.get("repeat_rule"),
        description="来自 QQ · " + row.source,
    )


async def attach(db, row):
    task = make_task(row)
    db.add(task)
    await db.flush()
    row.task_id = task.id


async def ingest(data, owner, db, smart):
    draft = extract(data.text, data.received_at)
    if not draft:
        await db.commit()
        return {"result": "filtered"}
    identity = [
        data.source,
        "".join(data.text.split()),
        data.received_at.astimezone(CHINA).date().isoformat(),
    ]
    fingerprint = digest(json.dumps(identity, ensure_ascii=False))
    for index, part in enumerate(split_drafts(data.text, data.received_at, draft)):
        row = Suggestion(
            owner_id=owner,
            source=data.source,
            received_at=data.received_at.astimezone(timezone.utc),
            fingerprint=digest(f"{fingerprint}/{index}") if index else fingerprint,
            draft=part,
            state="automatic" if smart and part["clear"] else "pending",
        )
        db.add(row)
    try:
        await db.flush()
        if row.state == "automatic":
            await attach(db, row)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        if await db.scalar(
            select(Suggestion.id).where(
                Suggestion.owner_id == owner, Suggestion.fingerprint == fingerprint
            )
        ):
            return {"result": "duplicate"}
        raise
    return {"result": row.state}


@devices.post("/events")
async def event(data: Event, link: Device, db: DbSession):
    prefs = await db.get(QQLink, link.owner_id)
    if data.source not in prefs.sources:
        raise HTTPException(403, "来源未获授权")
    link.seen = int(time.time())
    age = datetime.now(timezone.utc) - data.received_at
    if age > timedelta(hours=24) or age < timedelta(minutes=-5):
        raise HTTPException(422, "请检查系统时间")
    return await ingest(
        data, link.owner_id, db, prefs.mode == "smart" and age < timedelta(minutes=5)
    )


@router.post("/manual")
async def manual(data: Event, db: DbSession, user: CurrentUser):
    return await ingest(data, user.id, db, False)


@router.get("/inbox")
async def inbox(db: DbSession, user: CurrentUser):
    rows = await db.scalars(
        select(Suggestion)
        .where(
            Suggestion.owner_id == user.id,
            Suggestion.state != "ignored",
            Suggestion.source != "",
        )
        .order_by(Suggestion.id.desc())
    )
    return [
        dict(
            id=r.id,
            source=r.source,
            state=r.state,
            task_id=r.task_id,
            received_at=r.received_at.replace(tzinfo=timezone.utc)
            if not r.received_at.tzinfo
            else r.received_at,
            **r.draft,
        )
        for r in rows
    ]


@router.post("/inbox/{item_id}")
async def decide(item_id: int, data: Decision, db: DbSession, user: CurrentUser):
    query = update(Suggestion).where(
        Suggestion.id == item_id,
        Suggestion.owner_id == user.id,
        Suggestion.state == "pending",
    )
    if data.action == "ignore":
        query = query.values(state="ignored", draft={}, source="")
    else:
        query = query.values(state="accepted")
    if (await db.execute(query)).rowcount != 1:
        raise HTTPException(404, "建议不存在或已处理")
    row = await db.get(Suggestion, item_id)
    if data.action == "accept":
        draft = dict(row.draft)
        if data.title:
            draft["title"] = data.title
        if data.priority:
            draft["priority"] = data.priority
        if "due_date" in data.model_fields_set:
            draft["due_date"] = data.due_date.isoformat() if data.due_date else None
            if data.due_date:
                draft["planned_date"] = (
                    data.due_date.astimezone(CHINA).date().isoformat()
                )
        if "planned_date" in data.model_fields_set:
            draft["planned_date"] = data.planned_date.isoformat() if data.planned_date else None
            if not draft["planned_date"]:
                draft["repeat_rule"] = None
        if "repeat_rule" in data.model_fields_set:
            draft["repeat_rule"] = data.repeat_rule if draft["planned_date"] else None
        draft["category"] = category(draft["title"])
        draft["reminder_minutes"] = data.reminder_minutes if draft["due_date"] else None
        row.draft = draft
        await attach(db, row)
    await db.commit()
    return {"task_id": row.task_id}


@router.get("/summary")
async def summary(db: DbSession, user: CurrentUser):
    counts = (
        await db.execute(
            select(Suggestion.state, func.count(), func.max(Suggestion.id))
            .where(Suggestion.owner_id == user.id)
            .group_by(Suggestion.state)
        )
    ).all()
    return {name: [count, last] for name, count, last in counts}
