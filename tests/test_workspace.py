from tests.utils import create_task, register_and_login

ROOT = "/api/v1"


async def test_projects_planning_and_isolation(client):
    a = await register_and_login(client)
    b = await register_and_login(client, email="b@example.org", username="另一位")
    url = ROOT + "/projects"
    p = (await client.post(url, headers=a, json={"name": "练习"})).json()
    assert (await client.get(url, headers=b)).json() == []
    assert (await client.post(url, headers=a, json={"name": "练习"})).status_code == 409
    assert (await client.delete(f"{url}/{p['id']}", headers=b)).status_code == 404
    data = dict(
        title="准备面试",
        project_id=p["id"],
        tags=["算法"],
        planned_date="2026-10-10",
        subtasks=[{"title": "链表", "done": True}],
        priority="high",
    )
    assert (await client.post(ROOT + "/tasks", headers=b, json=data)).status_code == 404
    task = await create_task(client, a, **data)
    assert task["subtasks"] == data["subtasks"] and task["tags"] == data["tags"]
    assert (await client.get(ROOT + "/tasks?priority=low", headers=a)).json()[
        "total"
    ] == 0
    assert (await client.delete(f"{url}/{p['id']}", headers=a)).status_code == 204
    assert (await client.get(ROOT + "/tasks", headers=a)).json()["items"][0][
        "project_id"
    ] is None


async def test_focus_retry_is_scoped_to_owner_and_session(client):
    a = await register_and_login(client)
    b = await register_and_login(client, email="b@example.org", username="另一位")
    url = ROOT + "/focus"
    data = {"minutes": 25, "session_id": "1" * 32}
    first = await client.post(url, headers=a, json=data)
    assert first.status_code == 201
    assert first.json() == (await client.post(url, headers=a, json=data)).json()
    assert (await client.post(url, headers=b, json=data)).json()["id"] != first.json()["id"]
    for field, value, status in [("minutes", 15, 409), ("session_id", "bad", 422)]:
        response = await client.post(url, headers=a, json=data | {field: value})
        assert response.status_code == status
    assert len((await client.get(url, headers=a)).json()) == 1
    await client.post(url, headers=a, json=data | {"session_id": "2" * 32})
    assert len((await client.get(url, headers=a)).json()) == 2


async def test_trash_and_focus(client):
    a = await register_and_login(client)
    b = await register_and_login(client, email="b@example.org", username="用户B")
    task = await create_task(client, a)
    task_url = ROOT + "/tasks/" + str(task["id"])
    data = dict(minutes=25, task_id=task["id"])
    assert (await client.post(ROOT + "/focus", headers=b, json=data)).status_code == 404
    assert (await client.post(ROOT + "/focus", headers=a, json=data)).status_code == 201
    assert (await client.get(ROOT + "/focus", headers=b)).json() == []
    assert (await client.delete(task_url + "/purge", headers=a)).status_code == 404
    await client.delete(task_url, headers=a)
    assert (await client.get(ROOT + "/tasks/stats", headers=a)).json()["total"] == 0
    assert (await client.get(ROOT + "/tasks?trash=true", headers=a)).json()[
        "total"
    ] == 1
    assert (await client.get(ROOT + "/tasks?trash=true", headers=b)).json()[
        "total"
    ] == 0
    assert (await client.post(task_url + "/restore", headers=b)).status_code == 404
    assert (await client.delete(task_url + "/purge", headers=b)).status_code == 404
    assert (await client.post(task_url + "/restore", headers=a)).json()[
        "deleted_at"
    ] is None
    await client.delete(task_url, headers=a)
    assert (await client.delete(task_url + "/purge", headers=a)).status_code == 204
    assert (await client.post(task_url + "/restore", headers=a)).status_code == 404
    assert (await client.get(ROOT + "/focus", headers=a)).json()[0]["task_id"] is None


async def test_repeat_once_and_completion_date(client):
    a = await register_and_login(client)
    task = await create_task(
        client,
        a,
        status="in_progress",
        repeat_rule="monthly",
        planned_date="2028-01-31",
        due_date="2028-01-31T10:00:00+08:00",
        reminder_minutes=30,
        subtasks=[{"title": "复盘", "done": True}],
    )
    path = ROOT + "/tasks/" + str(task["id"])

    async def change(**data):
        response = await client.patch(path, headers=a, json=data)
        assert response.status_code == 200, response.text
        return response.json()

    done = await change(status="done")
    assert done["previous_status"] == "in_progress" and done["completed_at"]
    assert (await change(title="已复盘"))["completed_at"] == done["completed_at"]
    assert (await change(status="in_progress"))["completed_at"] is None
    await change(status="done")
    records = (await client.get(ROOT + "/tasks", headers=a)).json()
    assert records["total"] == 2
    new = records["items"][0]
    assert new["planned_date"] == "2028-02-29" and not new["subtasks"][0]["done"]
    assert new["due_date"].startswith("2028-02-29T02:00")
    assert new["status"] == "todo" and new["completed_at"] is None


async def test_bad_planning_inputs(client):
    auth = await register_and_login(client)
    for extra in [
        {"repeat_rule": "daily"},
        {"reminder_minutes": 10},
        {"tags": [" "]},
        {"subtasks": [{"title": " "}]},
    ]:
        result = await client.post(
            ROOT + "/tasks", json={"title": "无效", **extra}, headers=auth
        )
        assert result.status_code == 422
