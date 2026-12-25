from pydantic import BaseModel, ConfigDict, Field


class ProjectInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=50)
    color: str = Field(default="#635BD9", pattern="^#[0-9a-fA-F]{6}$")
