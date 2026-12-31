"""Import an explicitly chosen, offline TaskFlow database into a separate profile."""
from contextlib import closing
from pathlib import Path
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

REVISIONS = {"0004_sync", "0005_backups", "0006_schedule"}


def check_copy(conn):
    conn.execute("PRAGMA trusted_schema=OFF")
    if conn.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise ValueError("integrity")
    if conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type IN ('trigger','view') "
        "OR upper(sql) LIKE 'CREATE VIRTUAL%'"
    ).fetchone():
        raise ValueError("schema")
    revisions = conn.execute("SELECT version_num FROM alembic_version").fetchall()
    if len(revisions) != 1 or revisions[0][0] not in REVISIONS:
        raise ValueError("unsupported revision")
    if not conn.execute("SELECT id FROM users WHERE is_active=1").fetchone():
        raise ValueError("no active account")
    return revisions[0][0]


def migrate(file, root):
    if not file.is_absolute() or file.suffix.lower() != ".sqlite3":
        raise ValueError("expected database backup")
    if file.drive.startswith("\\\\") or file.is_symlink():
        raise ValueError("local copy required")
    file = file.resolve(strict=True)
    root = root.resolve()
    target = root / "Legacy"
    if (file.is_relative_to(root) or file.drive.startswith("\\\\") or target.exists()
            or target.is_symlink() or not file.is_file()):
        raise ValueError("invalid destination or duplicate import")
    before = file.stat()

    def stable():
        now = file.stat()
        if (now.st_mtime_ns, now.st_size, now.st_ino) != (
            before.st_mtime_ns, before.st_size, before.st_ino
        ) or any(Path(str(file) + ext).exists() for ext in ("-wal", "-journal", "-shm")):
            raise ValueError("workspace still open or changed")

    stable()
    with tempfile.TemporaryDirectory(dir=root, prefix="migration-") as folder:
        stage = Path(folder) / "Legacy"
        stage.mkdir()
        backup = stage / "before-import.sqlite3"
        # No SQLite connection is opened on the original file, even to verify it.
        shutil.copyfile(file, backup)
        stable()
        if before.st_size != backup.stat().st_size:
            raise ValueError("incomplete copy")
        db = stage / "taskflow.sqlite3"
        shutil.copyfile(backup, db)
        with closing(sqlite3.connect(db)) as conn:
            check_copy(conn)
        # A separate interpreter keeps the running workspace's settings and engine isolated.
        env = {**os.environ, "DATABASE_URL": "sqlite+aiosqlite:///" + db.as_posix()}
        subprocess.run(
            [sys.executable, "-I", "-B", "-c",
             "from alembic import command; from alembic.config import Config; "
             "command.upgrade(Config('alembic.ini'), 'head')"],
            cwd=Path(__file__).resolve().parent, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=90,
        )
        with closing(sqlite3.connect(db)) as conn:
            if check_copy(conn) != "0006_schedule":
                raise ValueError("migration incomplete")
            from app.db.base import Base
            for table in Base.metadata.sorted_tables:
                fields = {r[1] for r in conn.execute(f'PRAGMA table_info("{table.name}")')}
                if not set(table.columns.keys()).issubset(fields):
                    raise ValueError("incompatible schema")
            with conn:
                # Keep workspace UUIDs and row IDs. Never carry over device access.
                conn.execute("UPDATE sync_links SET invite=NULL, invite_until=NULL,"
                             "credential=NULL, expires=NULL, seen=NULL")
                conn.execute("DELETE FROM qq_devices")
        stable()
        # Windows rename fails if the destination exists. Publish only the verified directory.
        stage.rename(target)
