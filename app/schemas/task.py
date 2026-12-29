"""任务相关的请求 / 响应模型。"""

from datetime import date, datetime, timezone
from typing import Annotated, Literal

from pydantic import AwareDatetime, StringConstraints, field_serializer

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.task import TaskPriority, TaskStatus


Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)
]


class CheckItem(BaseModel):
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]
    done: bool = False


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    start: str | None = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    minutes: int = Field(ge=1, le=1440)
    alerts: list[Literal[-15, 0, 10, 30, 60, 1440]] = Field(max_length=6)

    @field_validator("alerts", mode="before")
    @classmethod
    def unique_offsets(cls, value):
        if (
            not isinstance(value, list)
            or any(type(n) is not int for n in value)
            or len(set(value)) != len(value)
        ):
            raise ValueError("请检查提醒时间")
        return value


class PlanSlot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    planned_date: date | None
    schedule: Schedule | None


class PlanChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int = Field(gt=0, strict=True)
    due_date: AwareDatetime | None
    before: PlanSlot
    after: PlanSlot


class PlanBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    changes: list[PlanChange] = Field(min_length=1, max_length=35)


class Planning(BaseModel):
    schedule: Schedule | None = None
    project_id: int | None = Field(None, gt=0)
    planned_date: date | None = None
    tags: list[Label] = Field(default_factory=list, max_length=20)
    subtasks: list[CheckItem] = Field(default_factory=list, max_length=100)
    repeat_rule: Literal["daily", "weekly", "monthly"] | None = None
    reminder_minutes: int | None = Field(None, ge=0, le=10080)
    sort_order: float = Field(0, allow_inf_nan=False)


class TaskBase(Planning):
    title: str = Field(min_length=1, max_length=200, examples=["完成 FastAPI 练习"])
    description: str | None = Field(default=None, max_length=5000)
    status: TaskStatus = TaskStatus.TODO
    priority: TaskPriority = TaskPriority.MEDIUM
    due_date: datetime | None = None

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("标题不能为空")
        return value


class TaskCreate(TaskBase):
    due_date: AwareDatetime | None = None


class TaskUpdate(Planning):
    """PATCH 请求：只传需要修改的字段。"""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    due_date: AwareDatetime | None = None

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("标题不能为空")
        return value


class TaskRead(TaskBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_id: int
    created_at: datetime
    updated_at: datetime
    previous_status: TaskStatus
    completed_at: datetime | None
    deleted_at: datetime | None

    @field_serializer(
        "created_at", "updated_at", "due_date", "completed_at", "deleted_at"
    )
    def utc_time(self, value: datetime | None) -> datetime | None:
        if value and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value


class TaskList(BaseModel):
    items: list[TaskRead]
    total: int
    page: int
    page_size: int
    pages: int


class TaskStats(BaseModel):
    total: int
    todo: int
    in_progress: int
    done: int
    completion_rate: float
