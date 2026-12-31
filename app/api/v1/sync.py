"""Account management stays on the PC. Paired devices can exchange data or deposit a copy."""
from hashlib import sha256
import os
import secrets
import time
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select, update

from app import __version__
from app.api.deps import CurrentUser, DbSession
from app.models import SyncLink, User
from app.services.sync import Exchange, exchange_workspace
from app.services.backups import receive_phone_copy

router = APIRouter(prefix="/sync", tags=["跨端同步"])
gateway = APIRouter(prefix="/sync")
Key = Annotated[str, Header(alias="X-TaskFlow-Sync", min_length=43, max_length=43)]
LIMIT = 12 * 1024 * 1024


def hashed(key):
    return sha256(key.encode()).hexdigest()


@router.get("/status")
async def status(db: DbSession, user: CurrentUser):
    link = await db.get(SyncLink, user.id)
    return {
        "enabled": bool(os.getenv("TF_MOBILE_PIN")),
        "paired": bool(link and link.expires and link.expires > time.time()),
        "inviting": bool(
            link and link.invite_until and link.invite_until > time.time()
        ),
        "seen": link.seen if link else None,
        "version": link.version if link else 0,
    }


@router.post("/pair")
async def invite(db: DbSession, user: CurrentUser, response: Response):
    if not os.getenv("TF_MOBILE_PIN"):
        raise HTTPException(409, "请在电脑启动窗口开启局域网同步，源码版请使用 start-phone.cmd")
    link = await db.get(SyncLink, user.id) or SyncLink(owner_id=user.id)
    secret = secrets.token_urlsafe(32)
    link.invite = hashed(secret)
    link.invite_until = int(time.time()) + 300
    db.add(link)
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {
        "code": "|".join(
            (
                "tf2",
                os.environ["TF_MOBILE_IP"],
                os.environ["TF_MOBILE_PIN"],
                link.workspace,
                secret,
            )
        ),
        "until": link.invite_until,
    }


@router.delete("/pair", status_code=204)
async def revoke(db: DbSession, user: CurrentUser):
    await db.execute(
        update(SyncLink)
        .where(SyncLink.owner_id == user.id)
        .values(
            invite=None, invite_until=None, credential=None, expires=None, seen=None
        )
    )
    await db.commit()


def active():
    return SyncLink.owner_id.in_(select(User.id).where(User.is_active.is_(True)))


async def guard_edit(
    request: Request,
    db: DbSession,
    user: CurrentUser,
    x_taskflow_version: Annotated[int | None, Header()] = None,
):
    """Serialize a browser write against a phone exchange, including on SQLite."""
    if request.method == "GET" or x_taskflow_version is None:
        return
    current = await db.scalar(
        update(SyncLink)
        .where(SyncLink.owner_id == user.id)
        .values(version=SyncLink.version)
        .returning(SyncLink.version)
    )
    if (current or 0) != x_taskflow_version:
        raise HTTPException(409, "手机已同步新内容，请保留草稿并重新打开最新记录")


@gateway.post("/connect")
async def connect(db: DbSession, key: Key, response: Response):
    now = int(time.time())
    token = secrets.token_urlsafe(32)
    link = await db.scalar(
        update(SyncLink)
        .where(SyncLink.invite == hashed(key), SyncLink.invite_until > now, active())
        .values(
            invite=None,
            invite_until=None,
            credential=hashed(token),
            expires=now + 90 * 86400,
            seen=None,
        )
        .returning(SyncLink)
    )
    if not link:
        raise HTTPException(401, "配对码已失效")
    user = await db.get(User, link.owner_id)
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"workspace": link.workspace, "account": user.username, "token": token}


async def device_request(request, db, key, limit):
    # Don't acquire a database write lock while waiting for bytes over Wi-Fi.
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise HTTPException(413, "传输数据过大")
        body.extend(chunk)
    now = int(time.time())
    link = await db.scalar(
        update(SyncLink)
        .where(SyncLink.credential == hashed(key), SyncLink.expires > now, active())
        .values(seen=now)
        .returning(SyncLink)
    )
    if not link:
        raise HTTPException(401, "请重新配对")
    return link, body


@gateway.post("/backup")
async def deposit(request: Request, db: DbSession, key: Key):
    link, body = await device_request(request, db, key, 18 * 1024 * 1024)
    try:
        checksum = await receive_phone_copy(db, link.owner_id, body)
    except ValueError:
        raise HTTPException(422, "加密备份格式错误") from None
    await db.commit()
    return {"checksum": checksum}


@gateway.post("/exchange")
async def exchange(request: Request, db: DbSession, key: Key):
    link, body = await device_request(request, db, key, LIMIT)
    try:
        payload = Exchange.model_validate_json(body)
    except ValidationError:
        raise HTTPException(422, "同步数据格式错误") from None
    if payload.capabilities:
        if payload.changes or payload.choices:
            raise HTTPException(422, "检查连接时不能提交变更")
        await db.commit()
        return JSONResponse(
            {"schedule": True, "version": __version__, "backup": True, "retry_choices": True},
            headers={"Cache-Control": "no-store"},
        )
    result = await exchange_workspace(db, link, payload)
    # Reject oversized snapshots before committing any incoming writes.
    reply = JSONResponse(result, headers={"Cache-Control": "no-store"})
    if len(reply.body) > LIMIT:
        raise HTTPException(413, "同步数据过大")
    await db.commit()
    return reply
