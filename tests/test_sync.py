import json
import shutil
import subprocess
import time
import socket
from threading import Thread
from ipaddress import ip_address
from cryptography.hazmat.primitives import hashes
import uvicorn
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.main import app
from app.mobile import gateway_app, certificate
from tests.utils import register_and_login, create_task
from tests.mobile_store import phone  # noqa: F401

API = "/api/v1"
SYNC = API + "/sync"
HEADER = "X-TaskFlow-Sync"


@pytest_asyncio.fixture
async def lan(client, monkeypatch):
    monkeypatch.setenv("TF_MOBILE_IP", "192.168.1.5")
    monkeypatch.setenv("TF_MOBILE_PIN", "2" * 64)
    gateway = gateway_app()
    gateway.dependency_overrides.update(app.dependency_overrides)
    async with AsyncClient(
        transport=ASGITransport(app=gateway), base_url="https://test"
    ) as device:
        yield device


async def pair(client, lan, headers):
    response = await client.post(SYNC + "/pair", headers=headers)
    assert response.status_code == 200
    code = response.json()["code"].split("|")
    assert code[0] == "tf2"
    invite = {HEADER: code[-1]}
    link = (await lan.post(SYNC + "/connect", headers=invite)).json()
    assert link["workspace"] == code[-2]
    assert (await lan.post(SYNC + "/connect", headers=invite)).status_code == 401
    return {HEADER: link["token"]}


async def send(lan, key, changes=None, **options):
    result = await lan.post(
        SYNC + "/exchange", headers=key, json={"changes": changes or [], **options}
    )
    assert result.status_code == 200, result.text
    return result.json()


def create(kind, value):
    return dict(kind=kind, uid=uuid4().hex, base=None, value=value)


def edit(item, **patch):
    return dict(
        kind=item["kind"],
        uid=item["uid"],
        base=item["revision"],
        value=item["value"] | patch,
    )


@pytest.mark.asyncio
async def test_gateway_scope(client, lan, monkeypatch):
    user = await register_and_login(client)
    other = await register_and_login(client, email="other@test.com", username="other")
    await create_task(client, other)
    key = await pair(client, lan, user)
    assert (await send(lan, key))["records"] == []
    assert (await lan.get(API + "/tasks", headers=user)).status_code == 404
    assert (await lan.post(SYNC + "/pair", headers=user)).status_code == 404
    assert (await client.post(SYNC + "/exchange", headers=key)).status_code == 404
    assert (
        await lan.post(
            API + "/qq/heartbeat", headers={"X-TaskFlow-Device": key[HEADER]}
        )
    ).status_code == 401
    assert (
        await lan.post(SYNC + "/exchange", headers={HEADER: "x" * 43})
    ).status_code == 401
    await client.delete(SYNC + "/pair", headers=user)
    assert (await lan.post(SYNC + "/exchange", headers=key)).status_code == 401
    code = (await client.post(SYNC + "/pair", headers=user)).json()["code"]
    later = time.time() + 301
    monkeypatch.setattr(time, "time", lambda: later)
    assert (
        await lan.post(SYNC + "/connect", headers={HEADER: code.split("|")[-1]})
    ).status_code == 401


@pytest.mark.asyncio
async def test_merge_replay_references_and_purge(client, lan):
    user = await register_and_login(client)
    key = await pair(client, lan, user)
    await client.post(API + "/projects", headers=user, json={"name": "测试"})
    await create_task(client, user)
    project = create("project", {"name": "测试", "color": "#112233"})
    task = create(
        "task",
        {
            "title": "手机",
            "project": project["uid"],
            "previous_status": "todo",
            "created_at": "2026-01-01T10:00:00Z",
            "completed_at": None,
            "deleted_at": None,
        },
    )
    focus = create(
        "focus",
        {"task": task["uid"], "minutes": 20, "finished_at": "2026-01-01T10:20:00Z"},
    )
    result = await send(lan, key, [focus, task, project])
    assert len(result["records"]) == 5
    assert (await send(lan, key, cursor=result["cursor"])) == {"unchanged": True}
    assert len((await send(lan, key, [focus, task]))["records"]) == 5
    mobile = next(x for x in result["records"] if x["uid"] == task["uid"])
    assert mobile["value"]["project"] == project["uid"]
    tasks = (await client.get(API + "/tasks", headers=user)).json()["items"]
    saved = next(t for t in tasks if t["title"] == "手机")
    assert (
        saved["project_id"]
        and (await client.get(API + "/focus", headers=user)).json()[0]["task_id"]
        == saved["id"]
    )
    await send(lan, key, [dict(edit(mobile), value=None)])
    assert (await client.get(API + "/focus", headers=user)).json()[0]["task_id"] is None
    assert len((await send(lan, key))["records"]) == 4


@pytest.mark.asyncio
async def test_keep_valid_choices_when_another_conflict_changes(client, lan):
    user = await register_and_login(client)
    key = await pair(client, lan, user)
    paths = []
    for title in ["甲", "乙"]:
        task = await create_task(client, user, title=title)
        paths.append(API + "/tasks/" + str(task["id"]))
    records = (await send(lan, key))["records"]
    changes = [edit(r, title="手机" + r["value"]["title"]) for r in records]
    for path, title in zip(paths, ["电脑甲", "电脑乙"]):
        await client.patch(path, headers=user, json={"title": title})
    first, second = (await send(lan, key, changes))["conflicts"]
    await client.patch(paths[1], headers=user, json={"title": "电脑乙新版"})
    choices = {first["ticket"]: "phone", second["ticket"]: "pc"}
    retry = (await send(lan, key, changes, choices=choices))["conflicts"]
    assert len(retry) == 2
    assert retry[0]["ticket"] == first["ticket"]
    assert retry[1]["ticket"] != second["ticket"]
    assert (await client.get(paths[0], headers=user)).json()["title"] == "电脑甲"
    choices = {retry[0]["ticket"]: "phone", retry[1]["ticket"]: "pc"}
    result = await send(lan, key, changes, choices=choices)
    assert [r["value"]["title"] for r in result["records"]] == ["手机甲", "电脑乙新版"]


@pytest.mark.asyncio
async def test_atomic_conflict_and_stale_decision(client, lan):
    user = await register_and_login(client)
    key = await pair(client, lan, user)
    t = await create_task(client, user)
    path = API + "/tasks/" + str(t["id"])
    record = (await send(lan, key))["records"][0]
    await client.patch(path, headers=user, json={"title": "电脑"})
    changes = [edit(record, title="手机"), create("project", {"name": "离线"})]
    conflict = (await send(lan, key, changes))["conflicts"][0]
    assert conflict["pc"]["title"] == "电脑"
    assert conflict["ordinary"] is True
    rescheduled = [edit(record, title="手机", planned_date="2030-02-01")]
    assert (await send(lan, key, rescheduled))["conflicts"][0]["ordinary"] is False
    assert not (await client.get(API + "/projects", headers=user)).json()
    await client.delete(path, headers=user)
    stale = (await send(lan, key, changes, choices={conflict["ticket"]: "phone"}))[
        "conflicts"
    ][0]
    assert stale["pc"]["deleted_at"]
    assert stale["ordinary"] is False
    result = await send(lan, key, changes, choices={stale["ticket"]: "phone"})
    assert len(result["records"]) == 2
    assert (await client.get(path, headers=user)).json()["title"] == "手机"
    assert (await client.get(SYNC + "/status", headers=user)).json()["version"] == 1
    stale_edit = await client.patch(
        path, headers={**user, "X-TaskFlow-Version": "0"}, json={"title": "旧草稿"}
    )
    assert stale_edit.status_code == 409
    assert (await send(lan, key, changes))["cursor"] == result["cursor"]
    await client.delete(path, headers=user)
    await client.delete(path + "/purge", headers=user)
    conflict = (await send(lan, key, changes))["conflicts"][0]
    assert conflict["pc"] is None
    assert conflict["ordinary"] is False
    result = await send(lan, key, changes, choices={conflict["ticket"]: "pc"})
    assert len(result["records"]) == 1


def test_schedule_probe_blocks_legacy_upload_and_retries_after_upgrade(phone):
    phone("/tasks", "POST", title="本机待发", planned_date="2030-03-02",
          schedule={"minutes": 20, "start": "11:00", "alerts": []})
    empty_probe = {"changes": [], "capabilities": True}
    for legacy in ({"records": [], "cursor": "x"}, {"schedule": "true"}):
        reply = phone("simulateExchange", response=legacy)
        assert reply == {"requests": [empty_probe], "blocked": True}
        assert phone("pending")["added"] == 1
    result = phone("simulateExchange", response={"schedule": True})
    assert not result["blocked"]
    assert result["requests"] == [empty_probe, {"changes": phone("changes"), "choices": {}}]


async def test_mobile_roundtrip(phone, client, lan):
    user = await register_and_login(client)
    key = await pair(client, lan, user)
    assert await send(lan, key, capabilities=True) == {
        "schedule": True, "version": app.version, "backup": True, "retry_choices": True
    }
    invalid = await lan.post(SYNC + "/exchange", headers=key, json={
        "capabilities": True, "changes": [create("project", {"name": "应拒绝"})]
    })
    assert invalid.status_code == 422
    assert not (await client.get(API + "/projects", headers=user)).json()
    schedule = dict(start="09:00", minutes=40, alerts=[0, -15])
    pc = await create_task(
        client,
        user,
        title="电脑",
        planned_date="2027-03-31",
        repeat_rule="monthly",
        due_date="2027-03-31T04:00:00Z",
        reminder_minutes=10,
        schedule=schedule,
    )
    pc_path = API + "/tasks/" + str(pc["id"])
    project = phone("/projects", "POST", name="示例", color="#abcdef")
    mobile = phone(
        "/tasks",
        "POST",
        title="手机",
        project_id=project["id"],
        subtasks=[dict(title="同步", done=False)],
        tags=["演示"],
    )
    focus = dict(task_id=mobile["id"], minutes=15, session_id="a" * 32)
    first = phone("/focus", "POST", **focus)
    assert phone("/focus", "POST", **focus) == first
    phone("/qq/settings", "PUT", sources=["测试组"], mode="review")
    phone("event", "POST", source="测试组", text="请明天下午三点提交示例")
    summary = phone("pending")
    assert summary["added"] == 3 and summary["focus"] == 1
    assert "测试组" not in str(summary) and "手机" not in str(summary)

    async def roundtrip(**options):
        sent = phone("changes")
        result = await send(lan, key, sent, **options)
        assert phone("apply", sent=sent, records=result["records"])
        assert not phone("changes")
        checked = phone("pending")
        assert not any(checked[k] for k in ("added", "edited", "removed"))
        return result["records"]

    sent = phone("changes")
    assert len(sent) == 3 and "测试组" not in str(sent)
    await send(lan, key, sent)  # Simulate a dropped first response.
    assert len(await roundtrip()) == 4
    assert phone("/focus", "POST", **focus)["id"] == first["id"]
    assert not phone("changes")
    assert len((await client.get(API + "/focus", headers=user)).json()) == 1
    tasks = phone("/tasks")
    assert len(tasks) == 2
    assert phone("/focus")[0]["task_id"] == mobile["id"]
    assert phone("/qq/settings")["sources"] == ["测试组"]
    local_pc = "/tasks/" + str(next(t for t in tasks if t["title"] == "电脑")["id"])
    assert next(t for t in tasks if t["title"] == "电脑")["schedule"] == schedule
    schedule["minutes"] = 50
    phone(local_pc, "PATCH", schedule=schedule)
    assert phone("pending")["edited"] == 1
    await roundtrip()
    assert (await client.get(pc_path, headers=user)).json()["schedule"] == schedule
    phone(local_pc, "DELETE")
    assert phone("pending")["trash"] == 1
    await roundtrip()
    assert (await client.get(pc_path, headers=user)).status_code == 404
    await client.post(pc_path + "/restore", headers=user)
    await roundtrip()
    assert not next(t for t in phone("/tasks") if t["title"] == "电脑")["deleted_at"]

    # Both sides finish the same recurrence while offline.
    phone(local_pc, "PATCH", status="done")
    await client.patch(pc_path, headers=user, json={"status": "done"})
    conflicts = (await send(lan, key, phone("changes"))).get("conflicts", [])
    await roundtrip(choices={c["ticket"]: "pc" for c in conflicts})
    assert len(phone("/tasks")) == 3
    assert len([t for t in phone("/tasks") if t["planned_date"] == "2027-04-30"]) == 1

    data = await send(lan, key)
    phone(local_pc, "PATCH", title="同步时新修改")
    assert not phone("apply", sent=[], records=data["records"])
    await roundtrip()
    assert (await client.get(pc_path, headers=user)).json()["title"] == "同步时新修改"
    await client.delete(pc_path, headers=user)
    await client.delete(pc_path + "/purge", headers=user)
    await roundtrip()
    assert len(phone("/tasks")) == 2
    phone("/projects/" + str(project["id"]), "DELETE")
    assert phone("pending")["removed"] == 1
    await roundtrip()
    assert all(not t["project_id"] for t in phone("/tasks"))


async def test_phone_copy_access_and_retention(client, lan):
    import base64

    user = await register_and_login(client)
    other = await register_and_login(client, email="other@demo.com", username="other")
    key = await pair(client, lan, user)
    url = SYNC + "/backup"
    history = API + "/backups"
    await client.post(history + "/save", headers=user)
    assert (await lan.post(url, content=b"not a file", headers=key)).status_code == 422
    assert (await client.post(url, headers=key)).status_code == 404
    for _ in range(8):
        file = (
            b"TFB1."
            + base64.b64encode(uuid4().bytes)
            + b"."
            + base64.b64encode(uuid4().bytes[:12])
            + b"."
            + base64.b64encode(uuid4().bytes * 2)
        )
        assert (await lan.post(url, content=file, headers=key)).status_code == 200
    points = (await client.get(history, headers=user)).json()
    assert len(points) == 8 and points[-1]["reason"] == "manual"
    assert all(p["reason"] == "phone" for p in points[:-1])
    path = history + "/" + str(points[0]["id"])
    assert (await client.get(path, headers=other)).status_code == 404
    # DELETE is idempotent even for absent IDs. Confirm the owner's file survives.
    assert (await client.delete(path, headers=other)).status_code == 204
    assert (await client.get(path, headers=user)).json() == {"encrypted": file.decode()}
    assert (await lan.get(path, headers=key)).status_code == 404
    await client.delete(SYNC + "/pair", headers=user)
    assert (await lan.post(url, content=file, headers=key)).status_code == 401


@pytest.mark.skipif(not shutil.which("node"), reason="Requires frontend Node runtime")
async def test_phone_recovery_after_unpair(phone, client, lan):
    """Recover a deposited copy without the phone, pairing or any prior sync."""
    user = await register_and_login(client)
    key = await pair(client, lan, user)
    project = phone("/projects", "POST", name="课程设计", color="#123456")
    task = phone(
        "/tasks", "POST", title="整理实验记录", project_id=project["id"],
        planned_date="2028-03-02", schedule=dict(start="11:15", minutes=45, alerts=[15, 0]),
        subtasks=[dict(title="检查图表", done=True)],
    )
    phone("/focus", "POST", task_id=task["id"], minutes=30)
    password = uuid4().hex
    payload = phone("seal", password=password)
    upload = await lan.post(SYNC + "/backup", content=payload.encode(), headers=key)
    assert upload.status_code == 200
    (await client.delete(SYNC + "/pair", headers=user)).raise_for_status()

    path = API + "/backups"
    assert (await client.get(path + "/current", headers=user)).json()["records"] == []
    [point] = (await client.get(path, headers=user)).json()
    download = await client.get(f"{path}/{point['id']}", headers=user)
    # Use the same TypeScript decoder as the desktop import dialog.
    decoded = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", """
        import { readFileSync } from 'node:fs'
        import { unseal } from './frontend/src/archive.ts'
        const { encrypted, password } = JSON.parse(readFileSync(0, 'utf8'))
        console.log(JSON.stringify(await unseal(encrypted, password)))
        """],
        input=json.dumps(dict(download.json(), password=password)),
        encoding="utf-8", stdout=subprocess.PIPE, check=True, timeout=30,
    )
    archive = json.loads(decoded.stdout)
    for expected in (3, 0):
        result = await client.post(
            path + "/restore", headers=user, json=dict(mode="merge", archive=archive)
        )
        assert result.json() == {"changed": expected}
    records = (await client.get(path + "/current", headers=user)).json()["records"]
    assert len(records) == 3
    by_kind = {r["kind"]: r for r in records}
    restored = by_kind["task"]["value"]
    assert restored["project"] == by_kind["project"]["uid"]
    assert by_kind["focus"]["value"]["task"] == by_kind["task"]["uid"]
    for field in ("title", "planned_date", "schedule", "subtasks"):
        assert restored[field] == task[field]


async def test_tls_loopback(phone, client, monkeypatch, tmp_path):
    """Real JVM HTTPS, ephemeral port and generated certificate. Never bind a LAN adapter."""
    cert = certificate(tmp_path, ip_address("127.0.0.1"))
    monkeypatch.setenv("TF_MOBILE_IP", "192.168.1.5")
    monkeypatch.setenv("TF_MOBILE_PIN", cert.fingerprint(hashes.SHA256()).hex())
    user = await register_and_login(client)
    await create_task(client, user, title="加密连接测试")
    code = (await client.post(SYNC + "/pair", headers=user)).json()["code"]
    gateway = gateway_app()
    gateway.dependency_overrides.update(app.dependency_overrides)
    server = uvicorn.Server(
        uvicorn.Config(
            gateway,
            ssl_certfile=str(tmp_path / "phone.crt"),
            ssl_keyfile=str(tmp_path / "phone.key"),
            access_log=False,
            log_level="error",
            ws="none",
        )
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        worker = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.02)
            assert server.started
            for host in (
                "8.8.8.8",
                "127.0.0.1",
                "192.168.1.999",
                "192.168.0.1/example",
            ):
                with pytest.raises(AssertionError, match="IllegalArgumentException"):
                    phone("peer", code=code.replace("192.168.1.5", host))
            bad = code.split("|")
            bad[2] = "0" * 64
            with pytest.raises(AssertionError, match="SSLHandshakeException"):
                phone("loopback", code="|".join(bad), pairing=True, port=port, body={})
            paired = phone("loopback", code=code, pairing=True, port=port, body={})
            probe = phone("loopback", code=paired, pairing=False, port=port, probe=True)
            assert probe.pop("checked") > 0
            assert probe == dict(schedule=True, version=app.version, backup=True, retryChoices=True)
            assert not phone("/tasks")
            phone("/tasks", "POST", title="手机新任务")
            file = phone("seal", password=uuid4().hex)
            assert phone("loopback", code=paired, pairing=False, port=port, file=file)
            assert phone("loopback", code=paired, pairing=False, port=port, file=file)
            history = (await client.get(API + "/backups", headers=user)).json()
            assert len(history) == 1 and history[0]["reason"] == "phone"
            point = API + "/backups/" + str(history[0]["id"])
            assert (await client.get(point, headers=user)).json() == {"encrypted": file}
            assert (await client.get(API + "/tasks", headers=user)).json()["total"] == 1
            changes = phone("changes")
            result = phone(
                "loopback",
                code=paired,
                pairing=False,
                port=port,
                body={"changes": changes},
            )
            assert phone("apply", sent=changes, records=result["records"])
            assert len(phone("/tasks")) == 2
            assert (await client.get(API + "/tasks", headers=user)).json()["total"] == 2
        finally:
            server.should_exit = True
            worker.join(timeout=5)
