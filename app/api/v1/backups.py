"""Authenticated desktop only. Restore and its safety snapshot commit together."""
from hashlib import sha256
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update

from app.api.deps import CurrentUser, DbSession
from app.api.v1.sync import guard_edit
from app.models import Backup, SyncLink, User
from app.services.backups import pack, protect
from app.services.sync import UID, Change, Digest, apply, decode, digest, snapshot


def no_store(response: Response):
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/backups", tags=["数据安全"], dependencies=[Depends(no_store)])


class Record(BaseModel):
    kind: Literal["task", "project", "focus"]
    uid: UID
    value: dict


class Archive(BaseModel):
    format: Literal[1]
    created: int
    records: list[Record] = Field(max_length=20000)


class Restore(BaseModel):
    mode: Literal["merge", "replace"]
    archive: Archive
    baseline: Digest | None = None


async def lock(db, owner):
    await db.execute(
        update(User).where(User.id == owner).values(is_active=User.is_active)
    )


@router.get("")
async def history(db: DbSession, user: CurrentUser):
    rows = await db.execute(
        select(Backup.id, Backup.created, Backup.reason, Backup.tasks)
        .where(Backup.owner_id == user.id)
        .order_by(Backup.id.desc())
    )
    return rows.mappings().all()


@router.post("/save")
async def save(db: DbSession, user: CurrentUser, daily: bool = False):
    await lock(db, user.id)
    key = await protect(db, user.id, "daily" if daily else "manual")
    await db.commit()
    return {"id": key}


@router.get("/current")
async def current(db: DbSession, user: CurrentUser):
    await lock(db, user.id)
    _, values = await snapshot(db, user.id)
    await db.commit()
    return pack(values)


@router.get("/baseline")
async def baseline(db: DbSession, user: CurrentUser):
    archive = await current(db, user)
    return {"archive": archive, "baseline": digest(archive["records"])}


@router.get("/{key}")
async def read(key: int, db: DbSession, user: CurrentUser):
    item = await db.scalar(
        select(Backup).where(Backup.owner_id == user.id, Backup.id == key)
    )
    if not item:
        raise HTTPException(404, "备份不存在")
    if sha256(item.payload.encode()).hexdigest() != item.checksum:
        raise HTTPException(409, "备份校验失败")
    if item.reason == "phone":
        return {"encrypted": item.payload}
    return json.loads(item.payload)


@router.delete("/{key}", status_code=204)
async def remove(key: int, db: DbSession, user: CurrentUser):
    await db.execute(delete(Backup).where(Backup.owner_id == user.id, Backup.id == key))
    await db.commit()


@router.post("/restore", dependencies=[Depends(guard_edit)])
async def restore(data: Restore, db: DbSession, user: CurrentUser):
    await lock(db, user.id)
    rows, values = await snapshot(db, user.id)
    if data.mode == "replace" and data.baseline is not None:
        if data.baseline != digest(pack(values)["records"]):
            raise HTTPException(409, "确认后本机数据已变化，已停止替换，请重新核对")
    writes = {}
    names = set()
    for record in data.archive.records:
        key = (record.kind, record.uid)
        item = decode(Change(**record.model_dump(), base=None))
        if key in writes or (record.kind == "project" and item["name"] in names):
            raise HTTPException(422, "备份含重复记录")
        if record.kind == "project":
            names.add(item["name"])
        writes[key] = item
    for item in writes.values():
        for ref in ("project", "task"):
            if item.get(ref) and (ref, item[ref]) not in writes:
                raise HTTPException(422, "备份关联不完整")
    if data.mode == "merge":
        writes = {key: v for key, v in writes.items() if key not in rows}
    else:
        writes.update({key: None for key in rows.keys() - writes.keys()})
    if writes:
        await protect(db, user.id, "restore", values)
        await apply(db, user.id, rows, writes)
        link = await db.get(SyncLink, user.id)
        if link:
            link.version += 1
        else:
            db.add(SyncLink(owner_id=user.id, version=1))
    await db.commit()
    return {"changed": len(writes)}
