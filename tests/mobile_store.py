"""JVM test adapter for the actual Android Store, using a disposable SQLite connection."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess

import pytest


@pytest.fixture
def phone(tmp_path):
    jar = Path(".tmp/android-json.jar")
    if not jar.exists() or not os.getenv("JAVA_HOME"):
        pytest.skip(
            "Set JAVA_HOME and provide .tmp/android-json.jar to test the mobile bridge"
        )
    assert (
        hashlib.sha256(jar.read_bytes()).hexdigest()
        == "dfb7bae2f404cfe0b72b4d23944698cb716b7665171812a0a4d0f5926c0fac79"
    )
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    files = [
        "Rules",
        "Tasks",
        "Inbox",
        "Store",
        "Reminders",
        "Capture",
        "SyncData",
        "Backup",
        "PortableBackup",
        "SyncPeer",
    ]
    subprocess.run(
        [
            jdk / "javac",
            "--release",
            "8",
            "-encoding",
            "UTF-8",
            "-cp",
            jar,
            "-d",
            tmp_path,
            *[f"android/mobile/src/{f}.java" for f in files],
            "android/mobile/test/Driver.java",
        ],
        check=True,
    )
    process = subprocess.Popen(
        [
            jdk / "java",
            "-cp",
            str(tmp_path) + os.pathsep + str(jar),
            "local.taskflow.mobile.Driver",
        ],
        text=True,
        encoding="utf8",
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    db = sqlite3.connect(":memory:")

    def call(path, method="GET", **data):
        with db:
            db.execute("BEGIN")
            outgoing = dict(path=path, method=method, data=data)
            while True:
                print(json.dumps(outgoing), file=process.stdin, flush=True)
                message = json.loads(process.stdout.readline())
                if "sql" not in message:
                    assert "error" not in message, message
                    return message["data"]
                outgoing = db.execute(message["sql"], message["params"]).fetchall()

    try:
        call("create")
        yield call
    finally:
        process.stdin.close()
        process.wait(timeout=5)
        db.close()
