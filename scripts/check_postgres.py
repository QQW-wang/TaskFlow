"""Run local-only PostgreSQL concurrency checks on a fresh disposable cluster."""
import asyncio
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


async def exercise():
    from httpx import ASGITransport, AsyncClient
    from app.db.session import engine
    from app.main import app
    from tests.test_plan import change, reverse, slot
    from tests.utils import create_task, register_and_login

    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await register_and_login(client)
            tasks = [await create_task(client, headers, title=f"样例{i}") for i in range(4)]
            batches = [
                [change(tasks[i], slot("2031-04-01", "09:00")),
                 change(tasks[i + 1], slot("2031-04-01", "10:00" if i else "11:00"))]
                for i in (0, 2)
            ]

            async def submit(rows):
                return await client.post("/api/v1/tasks/plan", headers=headers, json={"changes": rows})

            async def schedules():
                return [(await client.get("/api/v1/tasks/" + str(t["id"]), headers=headers))
                        .json()["schedule"] for t in tasks]

            for _ in range(3):
                results = await asyncio.gather(*(submit(b) for b in batches))
                codes = [r.status_code for r in results]
                assert sorted(codes) == [200, 409], codes
                winner = codes.index(200)
                assert [bool(item) for item in await schedules()] == [i // 2 == winner for i in range(4)]
                undo = reverse(batches[winner])
                responses = await asyncio.gather(submit(undo), submit(undo))
                assert sorted(r.status_code for r in responses) == [200, 409]
                assert not any(await schedules())
            print("PostgreSQL: competing batches and concurrent undo OK (3 rounds)")
            payload = {"minutes": 15, "session_id": secrets.token_hex(16), "task_id": tasks[0]["id"]}
            focus = "/api/v1/focus"
            replies = await asyncio.gather(*(
                client.post(focus, headers=headers, json=payload) for _ in range(8)
            ))
            assert all(r.status_code == 201 for r in replies)
            assert len({r.json()["id"] for r in replies}) == 1
            assert len((await client.get(focus, headers=headers)).json()) == 1
            print("PostgreSQL: eight focus retries produced one record")
            backup = "/api/v1/backups"
            state = (await client.get(backup + "/baseline", headers=headers)).json()
            await create_task(client, headers, title="核对后新建")
            stale = await client.post(backup + "/restore", headers=headers,
                                      json={"mode": "replace", **state})
            assert stale.status_code == 409
            assert not (await client.get(backup, headers=headers)).json()
            fresh = (await client.get(backup + "/baseline", headers=headers)).json()
            assert len(fresh["archive"]["records"]) == 6
            replace = {"mode": "replace", "baseline": fresh["baseline"], "archive": state["archive"]}
            responses = await asyncio.gather(*(
                client.post(backup + "/restore", headers=headers, json=replace) for _ in range(2)
            ))
            assert sorted(r.status_code for r in responses) == [200, 409]
            current = (await client.get(backup + "/current", headers=headers)).json()
            assert current["records"] == state["archive"]["records"]
            assert len((await client.get(backup, headers=headers)).json()) == 1
            print("PostgreSQL: stale restore blocked, competing restores committed exactly once")
    finally:
        await engine.dispose()


def main():
    if not __debug__:
        raise SystemExit("Run without Python optimization")
    sys.path.insert(0, str(ROOT))
    os.chdir(ROOT)
    temp = ROOT / ".tmp"
    temp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="pg-check-", dir=temp) as work:
        cluster = Path(work) / "data"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        password = secrets.token_hex(32)
        os.environ.update(
            DATABASE_URL=f"postgresql+asyncpg://tf:{password}@127.0.0.1:{port}/postgres",
            JWT_SECRET_KEY=secrets.token_hex(32),
            SQL_ECHO="false",
        )
        secret = Path(work) / "init.pw"
        secret.write_text(password + "\n", encoding="ascii")
        subprocess.run(
            ["initdb", "-D", cluster, "-U", "tf", "--auth=scram-sha-256",
             f"--pwfile={secret}", "--encoding=UTF8", "--locale=C", "--no-sync"],
            stdout=subprocess.DEVNULL, check=True,
        )
        secret.unlink()
        pg = ["pg_ctl", "-D", cluster, "-w"]
        try:
            subprocess.run(pg + ["-l", Path(work) / "server.log", "-o",
                                 f"-h 127.0.0.1 -p {port}", "start"], check=True)
            subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=True)
            asyncio.run(exercise())
        finally:
            if (cluster / "postmaster.pid").exists():
                subprocess.run(pg + ["-m", "fast", "stop"], check=True)


if __name__ == "__main__":
    main()
