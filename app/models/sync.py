"""The LAN workspace grant is independent of the notification helpers."""
from hashlib import sha256
from uuid import uuid4

from sqlalchemy import ForeignKey, String, Index
from sqlalchemy.orm import Mapped, mapped_column, declared_attr

from app.db.base import Base


def new_id():
    return uuid4().hex


def successor(parent: str):
    # Both devices may finish the same repeating task while offline.
    return sha256(("next:" + parent).encode()).hexdigest()[:32]


class SharedRow:
    @declared_attr.directive
    def __table_args__(cls):
        return (
            Index(
                "uq_" + cls.__tablename__ + "_sync", "owner_id", "sync_id", unique=True
            ),
        )

    # Legacy records receive a stable identity on their first exchange.
    sync_id: Mapped[str | None] = mapped_column(String(32), default=new_id)


class SyncLink(Base):
    __tablename__ = "sync_links"

    owner_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    workspace: Mapped[str] = mapped_column(String(32), unique=True, default=new_id)
    invite: Mapped[str | None] = mapped_column(String(64), unique=True)
    invite_until: Mapped[int | None]
    credential: Mapped[str | None] = mapped_column(String(64), unique=True)
    expires: Mapped[int | None]
    seen: Mapped[int | None]
    version: Mapped[int] = mapped_column(default=0)
