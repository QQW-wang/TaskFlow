"""Verify the desktop upgrade against a disposable pre-sync workspace."""
import os
import sqlite3
import subprocess
import sys


def test_desktop_upgrade(tmp_path):
    path = tmp_path / "upgrade.sqlite3"
    env = {**os.environ, "DATABASE_URL": "sqlite+aiosqlite:///" + path.as_posix()}

    def migrate(version):
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", version], env=env, check=True
        )

    migrate("0003_qq")
    with sqlite3.connect(path) as db:
        db.executescript(
            """
          INSERT INTO users(id,email,username,hashed_password) VALUES(1,'test@example.org','test','unused');
          INSERT INTO projects(id,owner_id,name,color) VALUES(5,1,'样例','#112233');
          INSERT INTO tasks(id,owner_id,title,project_id,status) VALUES(8,1,'旧任务',5,'done');
          INSERT INTO focus_sessions(id,owner_id,task_id,minutes) VALUES(9,1,8,25);
          INSERT INTO qq_links(owner_id,sources,mode) VALUES(1,'[]','review');
        """
        )
    db.close()
    migrate("0004_sync")
    with sqlite3.connect(path) as db:
        db.execute("UPDATE tasks SET sync_id=? WHERE id=8", ("b" * 32,))
        db.execute(
            "INSERT INTO sync_links(owner_id,workspace,version) VALUES(1,?,6)",
            ("a" * 32,),
        )
    db.close()
    migrate("0005_backups")
    with sqlite3.connect(path) as db:
        assert "schedule" not in [r[1] for r in db.execute("PRAGMA table_info(tasks)")]
    db.close()
    migrate("head")
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT schedule FROM tasks WHERE id=8").fetchone() == (None,)
        assert db.execute(
            "SELECT t.title,t.status,p.name,f.minutes FROM tasks t "
            "JOIN projects p ON p.id=t.project_id JOIN focus_sessions f ON t.id=f.task_id"
        ).fetchall() == [("旧任务", "done", "样例", 25)]
        assert db.execute("SELECT mode FROM qq_links").fetchone() == ("review",)
        assert db.execute("SELECT version FROM sync_links").fetchone() == (6,)
        assert db.execute("SELECT sync_id FROM tasks").fetchone() == ("b" * 32,)
        assert not db.execute("SELECT * FROM backups").fetchall()
    db.close()
