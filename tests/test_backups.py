import copy
import pytest
from tests.mobile_store import phone  # noqa: F401
from tests.utils import create_task, register_and_login

API = "/api/v1"
B = API + "/backups"


async def test_atomic_replace_baseline_preserves_late_edits(phone, client):
    user = await register_and_login(client)
    task = await create_task(client, user)
    snapshot = (await client.get(B + "/baseline", headers=user)).json()
    path = API + "/tasks/" + str(task["id"])
    await client.patch(path, headers=user, json={"title": "核对后修改"})
    result = await client.post(B + "/restore", headers=user, json={"mode": "replace", **snapshot})
    assert result.status_code == 409
    assert (await client.get(path, headers=user)).json()["title"] == "核对后修改"
    assert not (await client.get(B, headers=user)).json()
    fresh = (await client.get(B + "/baseline", headers=user)).json()
    snapshot["baseline"] = fresh["baseline"]
    result = await client.post(B + "/restore", headers=user, json={"mode": "replace", **snapshot})
    assert result.status_code == 200
    assert (await client.get(path, headers=user)).json()["title"] == task["title"]

    phone("/tasks", "POST", title="手机")
    copy = phone("/backups/baseline")
    phone("/focus", "POST", minutes=20, task_id=None)
    with pytest.raises(AssertionError, match="已停止替换"):
        phone("/backups/restore", "POST", mode="replace", **copy)
    assert len(phone("/focus")) == 1 and not phone("/backups")
    copy["baseline"] = phone("/backups/baseline")["baseline"]
    phone("/backups/restore", "POST", mode="replace", **copy)
    assert not phone("/focus") and len(phone("/backups")) == 1


async def test_isolation_retention_and_rollback(client):
    user = await register_and_login(client)
    other = await register_and_login(client, email="other@test.com", username="other")
    task = await create_task(client, user)
    for _ in range(2):
        await client.post(B + "/save?daily=true", headers=user)
    for _ in range(8):
        await client.post(B + "/save", headers=user)
    history = (await client.get(B, headers=user)).json()
    assert len(history) == 8 and history[-1]["reason"] == "daily"
    path = B + "/" + str(history[0]["id"])
    assert (await client.get(path, headers=other)).status_code == 404
    data = (await client.get(path, headers=user)).json()
    assert len(data["records"]) == 1
    data["records"][0]["value"]["project"] = "1" * 32
    assert (
        await client.post(
            B + "/restore", json=dict(mode="replace", archive=data), headers=user
        )
    ).status_code == 422
    assert (await client.get(B, headers=user)).json() == history
    assert (await client.get(API + "/tasks", headers=user)).json()["total"] == 1
    url = API + "/tasks/" + str(task["id"])
    await client.delete(url, headers=user)
    await client.delete(url + "/purge", headers=user)
    assert (await client.get(B, headers=user)).json()[0]["reason"] == "purge"
    valid = (await client.get(path, headers=user)).json()
    restored = await client.post(
        B + "/restore", json=dict(mode="merge", archive=valid), headers=user
    )
    assert restored.json() == {"changed": 1}
    assert (await client.get(B, headers=user)).json()[0]["reason"] == "restore"
    assert (await client.get(API + "/tasks", headers=user)).json()["total"] == 1
    assert (await client.get(B, headers=other)).json() == []


async def test_mobile_and_desktop_archive(phone, client):
    user = await register_and_login(client)
    project = phone("/projects", "POST", name="样例", color="#123456")
    task = phone(
        "/tasks",
        "POST",
        title="备份",
        planned_date="2028-03-02",
        schedule=dict(start="11:15", minutes=45, alerts=[]),
        project_id=project["id"],
        subtasks=[dict(title="步骤", done=True)],
    )
    phone("/focus", "POST", task_id=task["id"], minutes=30)
    phone("/qq/settings", "PUT", sources=["测试群"], mode="review")
    for i in range(2):
        phone("/backups/save?daily=true", "POST")
    assert len(phone("/backups")) == 1
    key = phone("/backups/save", "POST")["id"]
    archive = phone("/backups/" + str(key))
    assert len(archive["records"]) == 3 and "测试群" not in str(archive)
    assert (
        await client.post(
            B + "/restore", json=dict(mode="replace", archive=archive), headers=user
        )
    ).status_code == 200
    pc = (await client.get(B + "/current", headers=user)).json()
    assert len(pc["records"]) == 3
    assert (
        next(r["value"] for r in pc["records"] if r["kind"] == "task")["schedule"]
        == task["schedule"]
    )
    sent = phone("changes")
    records = [dict(r, revision="a" * 64) for r in pc["records"]]
    assert phone("apply", sent=sent, records=records)
    assert not phone("changes")
    path = "/tasks/" + str(task["id"])
    phone(path, "PATCH", title="新标题")
    assert phone("/backups/restore", "POST", mode="merge", archive=pc)["changed"] == 0
    assert phone("/tasks")[0]["title"] == "新标题"
    invalid = copy.deepcopy(pc)
    invalid["records"][-1]["value"]["task"] = "b" * 32
    before = phone("/backups")
    with pytest.raises(AssertionError):
        phone("/backups/restore", "POST", mode="replace", archive=invalid)
    assert phone("/backups") == before and phone("/tasks")[0]["title"] == "新标题"
    phone(path, "DELETE")
    phone(path + "/purge", "DELETE")
    assert phone("/backups")[0]["reason"] == "purge"
    phone("/backups/restore", "POST", mode="replace", archive=pc)
    t = phone("/tasks")[0]
    assert t["title"] == "备份" and t["subtasks"][0]["done"]
    assert phone("/focus")[0]["task_id"] == t["id"]
    assert phone("/projects")[0]["id"] == t["project_id"]
    assert phone("/qq/settings")["sources"] == ["测试群"]
    assert phone("/backups")[0]["reason"] == "restore"
    assert any(c["kind"] == "task" and c["base"] == "a" * 64 for c in phone("changes"))


def test_restore_before_repeat_and_complete_again(phone):
    task = phone(
        "/tasks", "POST", title="例行任务", planned_date="2027-01-01", repeat_rule="daily"
    )
    path = "/tasks/" + str(task["id"])
    saved = phone("/backups/current")
    phone(path, "PATCH", status="done")
    phone("/backups/restore", "POST", mode="replace", archive=saved)
    assert len(phone("/tasks")) == 1
    phone(path, "PATCH", status="done")
    assert len(phone("/tasks")) == 2


async def test_failed_checkpoint_blocks_purge(client, db_engine):
    user = await register_and_login(client)
    task = await create_task(client, user)
    url = API + "/tasks/" + str(task["id"])
    await client.delete(url, headers=user)
    from sqlalchemy.exc import IntegrityError

    async with db_engine.begin() as conn:
        await conn.exec_driver_sql(
            "CREATE TRIGGER fail_save BEFORE INSERT ON backups BEGIN SELECT RAISE(ABORT,'no space'); END"
        )
    with pytest.raises(IntegrityError):
        await client.delete(url + "/purge", headers=user)
    assert (await client.get(API + "/tasks?trash=true", headers=user)).json()[
        "total"
    ] == 1
    assert not (await client.get(B, headers=user)).json()
