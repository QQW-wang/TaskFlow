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
    assert not (await client.get(API + "/projects", headers=user)).json()
    await client.delete(path, headers=user)
    stale = (await send(lan, key, changes, choices={conflict["ticket"]: "phone"}))[
        "conflicts"
    ][0]
    assert stale["pc"]["deleted_at"]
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
    result = await send(lan, key, changes, choices={conflict["ticket"]: "pc"})
    assert len(result["records"]) == 1


async def test_mobile_roundtrip(phone, client, lan):
    user = await register_and_login(client)
    key = await pair(client, lan, user)
    assert await send(lan, key, capabilities=True) == {"schedule": True}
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
    phone("/focus", "POST", task_id=mobile["id"], minutes=15)
    phone("/qq/settings", "PUT", sources=["测试组"], mode="review")
    phone("event", "POST", source="测试组", text="请明天下午三点提交示例")

    async def roundtrip(**options):
        sent = phone("changes")
        result = await send(lan, key, sent, **options)
        assert phone("apply", sent=sent, records=result["records"])
        assert not phone("changes")
        return result["records"]

    sent = phone("changes")
    assert len(sent) == 3 and "测试组" not in str(sent)
    await send(lan, key, sent)  # Simulate a dropped first response.
    assert len(await roundtrip()) == 4
    tasks = phone("/tasks")
    assert len(tasks) == 2
    assert phone("/focus")[0]["task_id"] == mobile["id"]
    assert phone("/qq/settings")["sources"] == ["测试组"]
    local_pc = "/tasks/" + str(next(t for t in tasks if t["title"] == "电脑")["id"])
    assert next(t for t in tasks if t["title"] == "电脑")["schedule"] == schedule
    schedule["minutes"] = 50
    phone(local_pc, "PATCH", schedule=schedule)
    await roundtrip()
    assert (await client.get(pc_path, headers=user)).json()["schedule"] == schedule
    phone(local_pc, "DELETE")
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
    await roundtrip()
    assert all(not t["project_id"] for t in phone("/tasks"))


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
            phone("/tasks", "POST", title="手机新任务")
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
