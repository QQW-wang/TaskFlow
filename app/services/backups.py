"""Account snapshots contain workspace records only, never pairing or login data."""
from datetime import date, datetime, timedelta
import base64
from hashlib import sha256
import json
import time

from sqlalchemy import delete, select

from app.models import Backup
from app.services.sync import snapshot


def pack(values):
    return {
        "format": 1,
        "created": int(time.time() * 1000),
        "records": [dict(kind=k, uid=u, value=v) for (k, u), v in values.items()],
    }


async def protect(db, owner, reason, values=None):
    today = date.today()
    daily = (Backup.owner_id == owner, Backup.reason == "daily")
    if reason == "daily":
        cutoff = int(
            datetime.combine(today - timedelta(days=6), datetime.min.time()).timestamp()
            * 1000
        )
        await db.execute(delete(Backup).where(*daily, Backup.created < cutoff))
        latest = await db.scalar(
            select(Backup.created).where(*daily).order_by(Backup.id.desc()).limit(1)
        )
        if latest and datetime.fromtimestamp(latest / 1000).date() == today:
            return
    if values is None:
        _, values = await snapshot(db, owner)
    data = pack(values)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    row = Backup(
        owner_id=owner,
        reason=reason,
        created=data["created"],
        tasks=sum(k == "task" for k, _ in values),
        payload=payload,
        checksum=sha256(payload.encode()).hexdigest(),
    )
    db.add(row)
    await db.flush()
    if reason != "daily":
        group = (
            Backup.reason == reason
            if reason in ("manual", "sync")
            else Backup.reason.notin_(["manual", "daily", "sync", "phone"])
        )
        older = (
            select(Backup.id)
            .where(Backup.owner_id == owner, group)
            .order_by(Backup.id.desc())
            .offset(7)
        )
        await db.execute(delete(Backup).where(Backup.id.in_(older)))
    return row.id


async def receive_phone_copy(db, owner, body):
    """Check the TFB1 envelope only. Only the user can decrypt and verify its contents."""
    text = body.decode("ascii")
    if text.count(".") != 3:
        raise ValueError()
    magic, salt, iv, data = text.split(".")
    if (
        magic != "TFB1"
        or len(salt) != 24
        or len(iv) != 16
        or len(base64.b64decode(salt, validate=True)) != 16
        or len(base64.b64decode(iv, validate=True)) != 12
        or not 16 < len(base64.b64decode(data, validate=True)) <= 12 * 1024 * 1024 + 16
    ):
        raise ValueError()
    checksum = sha256(body).hexdigest()
    group = (Backup.owner_id == owner, Backup.reason == "phone")
    existing = await db.scalar(
        select(Backup.id).where(*group, Backup.checksum == checksum)
    )
    if existing is None:
        db.add(
            Backup(
                owner_id=owner,
                reason="phone",
                tasks=0,
                created=int(time.time() * 1000),
                payload=text,
                checksum=checksum,
            )
        )
        await db.flush()
        older = select(Backup.id).where(*group).order_by(Backup.id.desc()).offset(7)
        await db.execute(delete(Backup).where(Backup.id.in_(older)))
    return checksum
