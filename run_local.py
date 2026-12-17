"""Start a loopback-only SQLite workspace, separate from the PostgreSQL deployment."""
import os
from pathlib import Path
import secrets
import sys

import uvicorn
from alembic import command
from alembic.config import Config


def main():
    root = Path(__file__).resolve().parent
    os.chdir(root)
    if not (root / "frontend/dist/index.html").is_file():
        raise SystemExit(
            "请先执行 npm --prefix frontend ci 和 npm --prefix frontend run build"
        )
    folder = root / ".local"
    folder.mkdir(exist_ok=True, mode=0o700)
    key = folder / "secret"
    if not key.exists():
        with key.open("x", encoding="ascii") as file:
            file.write(secrets.token_urlsafe(48))
        key.chmod(0o600)
    os.environ.update(
        DATABASE_URL="sqlite+aiosqlite:///./.local/taskflow.sqlite3",
        JWT_SECRET_KEY=key.read_text(encoding="ascii").strip(),
        API_V1_PREFIX="/api/v1",
        CORS_ORIGINS="http://127.0.0.1:8765",
    )
    os.environ.pop("TF_MOBILE_PIN", None)
    command.upgrade(Config("alembic.ini"), "head")
    if "--phone" in sys.argv:
        from app.mobile import start_gateway

        start_gateway(folder)
    print("TaskFlow 2.1   http://127.0.0.1:8765/app/")
    uvicorn.run("app.main:app", host="127.0.0.1", port=8765)


if __name__ == "__main__":
    main()
