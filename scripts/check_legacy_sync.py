"""Explicit pytest check using trusted local release worktrees, never their databases."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid

import pytest
if __name__ != "__main__":
    from tests.mobile_store import phone  # noqa: F401


async def desktop():
    from httpx import ASGITransport, AsyncClient
    from app.db.base import Base
    from app.db.session import engine
    from app.main import app
    from app.mobile import gateway_app
    from tests.test_sync import pair, send
    from tests.utils import create_task, register_and_login

    assert engine.url.get_backend_name() == "sqlite"
    assert Path(engine.url.database).resolve() == Path.cwd() / "test.sqlite3"
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with (
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
        AsyncClient(transport=ASGITransport(app=gateway_app()), base_url="https://test") as lan,
    ):
        user = await register_and_login(client)
        await create_task(client, user, title="样例")
        key = await pair(client, lan, user)
        response = await send(lan, key, capabilities=True)
        assert (await client.get("/api/v1/tasks", headers=user)).json()["total"] == 1
        print(json.dumps({"version": app.version, "reply": response}))
    await engine.dispose()


def test_legacy_capabilities(phone, tmp_path):
    phone("/tasks", "POST", title="离线日程", planned_date="2031-03-01",
          schedule={"minutes": 35, "start": "11:00", "alerts": []})
    for version in ("2.4", "2.6"):
        source = Path(".tmp") / ("publish" + version.replace(".", ""))
        if not (source / "app/main.py").is_file():
            pytest.fail("请准备可信的本地历史版本工作树 " + str(source))
        env = dict(os.environ, DATABASE_URL="sqlite+aiosqlite:///./test.sqlite3",
                   JWT_SECRET_KEY=uuid.uuid4().hex, SQL_ECHO="false",
                   TF_MOBILE_IP="192.168.1.5", TF_MOBILE_PIN="2" * 64)
        with tempfile.TemporaryDirectory(dir=tmp_path) as work:
            result = subprocess.run(
                [sys.executable, "-I", "-B", Path(__file__).resolve(), source.resolve()],
                cwd=work, env=env, capture_output=True, timeout=30,
            )
            if result.returncode:
                pytest.fail(f"{version} 旧版隔离环境启动失败")
            server = json.loads(result.stdout.splitlines()[-1])
        assert server["version"] == version + ".0"
        exchange = phone("simulateExchange", response=server["reply"])
        assert exchange["requests"][0] == {"capabilities": True, "changes": []}
        if version == "2.4":
            assert server["reply"]["records"]
            assert exchange["blocked"] and len(exchange["requests"]) == 1
        else:
            assert not exchange["blocked"] and len(exchange["requests"]) == 2
            assert exchange["requests"][1]["changes"] == phone("changes")
        assert phone("pending")["added"] == 1


if __name__ == "__main__":
    import asyncio

    if (len(sys.argv) != 2 or not sys.flags.isolated or not __debug__
            or os.environ.get("DATABASE_URL") != "sqlite+aiosqlite:///./test.sqlite3"
            or Path("test.sqlite3").exists()):
        raise SystemExit("Run python -m pytest scripts/check_legacy_sync.py instead")
    sys.path.insert(0, sys.argv[1])
    asyncio.run(desktop())
