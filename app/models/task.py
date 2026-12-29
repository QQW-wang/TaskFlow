"""ORM 模型：任务，以及任务状态 / 优先级枚举。"""

from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from typing import TYPE_CHECKING

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text, false, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.sync import SharedRow

if TYPE_CHECKING:
    from app.models.user import User


class TaskStatus(str, Enum):
    TODO = "todo"
    IN_PROGRESS = "in_progress"
    DONE = "done"


class TaskPriority(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class Task(SharedRow, Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 使用字符串保存枚举值：结构直观，也方便后续增加状态。
    status: Mapped[str] = mapped_column(
        String(20),
        default=TaskStatus.TODO.value,
        server_default=TaskStatus.TODO.value,
        index=True,
    )
    priority: Mapped[str] = mapped_column(
        String(10),
        default=TaskPriority.MEDIUM.value,
        server_default=TaskPriority.MEDIUM.value,
    )
    due_date: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    owner_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    planned_date: Mapped[date | None]
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    project_id: Mapped[int | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL")
    )
    previous_status: Mapped[str] = mapped_column(
        String(20), default="todo", server_default="todo"
    )
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    subtasks: Mapped[list[dict]] = mapped_column(
        JSON, default=list, server_default="[]"
    )
    repeat_rule: Mapped[str | None] = mapped_column(String(10))
    next_created: Mapped[bool] = mapped_column(default=False, server_default=false())
    reminder_minutes: Mapped[int | None]
    schedule: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    sort_order: Mapped[float] = mapped_column(default=0, server_default="0")

    owner: Mapped[User] = relationship(back_populates="tasks")
