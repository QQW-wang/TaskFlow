"""v1 路由汇总。"""

from fastapi import APIRouter

from app.api.v1 import auth, tasks, users, workspace, qq

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(tasks.router)
api_router.include_router(workspace.router)
api_router.include_router(qq.router)
api_router.include_router(qq.devices)
