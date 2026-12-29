"""v1 路由汇总。"""

from fastapi import APIRouter, Depends

from app.api.v1 import auth, tasks, users, workspace, qq, sync, backups

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(tasks.router, dependencies=[Depends(sync.guard_edit)])
api_router.include_router(workspace.router, dependencies=[Depends(sync.guard_edit)])
api_router.include_router(qq.router)
api_router.include_router(qq.devices)
api_router.include_router(sync.router)
api_router.include_router(backups.router)
