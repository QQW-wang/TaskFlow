"""Isolated Windows service. Only the parent GUI can issue commands through stdin."""
import asyncio
import base64
from contextlib import closing
import msvcrt
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import sys
import threading
import time
from ipaddress import ip_address, ip_network

ROOT = Path(__file__).resolve().parent
BASE = Path(sys.argv[1]).resolve()
os.chdir(ROOT)
BASE.mkdir(parents=True, exist_ok=True)
lock = (BASE / "desktop.lock").open("a+b")
msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
active = BASE / "use-legacy"
legacy = active.exists()
DATA = BASE / "Legacy" if legacy else BASE
database = DATA / "taskflow.sqlite3"
if legacy:
    # A missing/truncated imported DB must never be initialized as an empty account store.
    if not database.is_file() or not database.stat().st_size:
        raise RuntimeError("Missing imported workspace")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as check:
        check.execute("PRAGMA trusted_schema=OFF")
        if (check.execute("PRAGMA quick_check(1)").fetchone() != ("ok",)
                or not check.execute("SELECT id FROM users WHERE is_active=1").fetchone()):
            raise RuntimeError("Imported workspace unavailable")
key = DATA / "secret"
if not key.exists():
    with key.open("x", encoding="ascii") as f:
        f.write(secrets.token_urlsafe(48))
secret = key.read_text(encoding="ascii").strip()
if len(secret) < 48:
    raise RuntimeError("Invalid local secret")
for name in ("TF_MOBILE_PIN", "TF_MOBILE_IP"):
    os.environ.pop(name, None)
os.environ.update(
    DATABASE_URL="sqlite+aiosqlite:///" + database.as_posix(),
    JWT_SECRET_KEY=secret, JWT_ALGORITHM="HS256", API_V1_PREFIX="/api/v1",
    ACCESS_TOKEN_EXPIRE_MINUTES="1440", DEBUG="false", SQL_ECHO="false",
    APP_ENV="desktop", CORS_ORIGINS="",
)

import uvicorn
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from cryptography.hazmat.primitives import hashes
from fastapi import HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import select
from starlette.middleware.trustedhost import TrustedHostMiddleware

config = Config("alembic.ini")
head = ScriptDirectory.from_config(config).get_current_head()
if database.exists() and database.stat().st_size:
    with sqlite3.connect(database) as conn:
        revision = conn.execute("SELECT version_num FROM alembic_version").fetchone()
        if not revision or revision[0] != head:
            backup = DATA / ("pre-upgrade-" + secrets.token_hex(8) + ".sqlite3")
            with sqlite3.connect(backup) as copy:
                conn.backup(copy)
            copy.close()
    conn.close()
command.upgrade(config, "head")

from app.main import app
from app.mobile import certificate, gateway_app
from app.core.security import create_access_token
from app.db.session import async_session_factory
from app.models import User

app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1"])
tickets = {}
account = "desktop@taskflow.example.org"


async def workspace():
    async with async_session_factory() as db:
        user = await db.scalar(select(User).where(User.email == account))
        if user is None:
            user = User(username="本机工作区", email=account, hashed_password="!")
            db.add(user)
            await db.commit()
            await db.refresh(user)
        return user.id


@app.post("/desktop/session", include_in_schema=False)
async def session(payload: dict[str, str]):
    deadline = tickets.pop(payload.get("ticket", ""), 0)
    if legacy or time.monotonic() >= deadline:
        raise HTTPException(403)
    return JSONResponse({"access_token": create_access_token(app.state.desktop_user)},
                        headers={"Cache-Control": "no-store"})


def addresses():
    # Adapter enumeration is requested by the user, never on offline startup.
    ranges = [ip_network(r) for r in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
    return sorted({a for a in socket.gethostbyname_ex(socket.gethostname())[2]
                   if any(ip_address(a) in r for r in ranges)})


async def serve(target, host, port, **opts):
    sock = socket.socket()
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind((host, port))
        sock.setblocking(False)
        server = uvicorn.Server(uvicorn.Config(
            target, host=host, port=sock.getsockname()[1], access_log=False,
            proxy_headers=False, log_config=None, ws="none", **opts))
        task = asyncio.create_task(server.serve(sockets=[sock]))
        while not server.started:
            if task.done():
                await task
                raise RuntimeError("Failed to start")
            await asyncio.sleep(.02)
        return server, task
    except BaseException:
        sock.close()
        raise


async def stop(pair):
    pair[0].should_exit = True
    await pair[1]


def commands(loop, queue):
    try:
        for line in sys.stdin:
            loop.call_soon_threadsafe(queue.put_nowait, line.strip())
    finally:
        loop.call_soon_threadsafe(queue.put_nowait, "EXIT")


async def main():
    if not legacy:
        app.state.desktop_user = await workspace()
    try:
        local = await serve(app, "127.0.0.1", 18766 if legacy else 18765)
    except OSError:
        local = await serve(app, "127.0.0.1", 0)
    url = "http://127.0.0.1:%d/app/" % local[0].config.port
    queue = asyncio.Queue()
    threading.Thread(target=commands, args=(asyncio.get_running_loop(), queue), daemon=True).start()
    print("READY", url, flush=True)
    lan = None
    try:
        while True:
            cmd = await queue.get()
            if cmd == "EXIT":
                break
            if cmd == "SWITCH" or cmd.startswith("IMPORT "):
                try:
                    if lan:
                        raise ValueError("stop pairing before switching")
                    if cmd.startswith("IMPORT "):
                        from legacy import migrate
                        path = Path(base64.b64decode(cmd[7:], validate=True).decode("utf8"))
                        await asyncio.to_thread(migrate, path, BASE)
                    if legacy:
                        active.unlink()
                    elif (BASE / "Legacy" / "taskflow.sqlite3").is_file():
                        active.touch(exist_ok=False)
                    else:
                        raise ValueError("missing profile")
                    print("SWITCHED", flush=True)
                    break
                except Exception:
                    print("IMPORT_ERROR", flush=True)
                continue
            if cmd == "OPEN":
                if legacy:
                    print("URL", url + "#legacy", flush=True)
                    continue
                now = time.monotonic()
                for k in list(tickets):
                    if tickets[k] <= now:
                        del tickets[k]
                ticket = secrets.token_urlsafe(32)
                tickets[ticket] = now + 60
                print("URL", url + "#desktop=" + ticket, flush=True)
            elif cmd == "LIST":
                try:
                    print("IPS", *addresses(), flush=True)
                except OSError:
                    print("IPS", flush=True)
            elif cmd.startswith("LAN ") and not lan:
                host = cmd[4:]
                try:
                    if host not in addresses():
                        raise ValueError()
                    cert = certificate(DATA, ip_address(host))
                    lan = await serve(gateway_app(), host, 8766,
                                      ssl_keyfile=str(DATA / "phone.key"),
                                      ssl_certfile=str(DATA / "phone.crt"))
                    os.environ["TF_MOBILE_IP"] = host
                    os.environ["TF_MOBILE_PIN"] = cert.fingerprint(hashes.SHA256()).hex()
                    print("LAN", host, flush=True)
                except (OSError, ValueError, RuntimeError):
                    print("LAN_ERROR", flush=True)
            elif cmd == "OFF":
                os.environ.pop("TF_MOBILE_PIN", None)
                if lan:
                    await stop(lan)
                    lan = None
                print("OFF", flush=True)
    finally:
        if lan:
            await stop(lan)
        await stop(local)


if __name__ == "__main__":
    asyncio.run(main())
