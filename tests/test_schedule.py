from datetime import datetime

from app.services.qq import extract
from tests.utils import register_and_login, create_task


async def test_schedule_and_repeat(client):
    user = await register_and_login(client)
    path = "/api/v1/tasks"
    schedule = dict(start="09:30", minutes=55, alerts=[30, 0, -15])
    for invalid in [
        dict(start="24:00"),
        dict(minutes=0),
        dict(alerts=[0, 0]),
        dict(alerts=[-1]),
        dict(alerts=[False]),
    ]:
        response = await client.post(
            path, headers=user, json=dict(title="无效日程", schedule=schedule | invalid)
        )
        assert response.status_code == 422
    task = await create_task(
        client,
        user,
        schedule=schedule,
        planned_date="2027-02-18",
        due_date="2027-02-18T03:00:00Z",
        reminder_minutes=10,
        repeat_rule="weekly",
    )
    assert task["schedule"] == schedule
    await client.patch(
        path + "/" + str(task["id"]), headers=user, json={"status": "done"}
    )
    rows = (await client.get(path, headers=user)).json()["items"]
    child = next(t for t in rows if t["status"] == "todo")
    assert child["schedule"] == schedule and child["planned_date"] == "2027-02-25"
    result = await client.patch(
        path + "/" + str(child["id"]),
        headers=user,
        json={"planned_date": None, "reminder_minutes": None},
    )
    assert result.json()["schedule"] == dict(start=None, minutes=55, alerts=[])


async def test_review_multi_and_recurring(client):
    now = datetime.fromisoformat("2026-12-31T18:31:00+08:00")
    assert extract("请每天上午九点打卡", now)["planned_date"] == "2027-01-01"
    assert extract("请两天后提交作业", now)["planned_date"] == "2027-01-02"
    assert extract("请每周一上午九点开会", now)["repeat_rule"] == "weekly"
    user = await register_and_login(client)
    path = "/api/v1/qq"
    data = dict(source="样例组", received_at=now.isoformat(), text="请每天上午九点打卡；请两天后提交实验报告")
    for expected in ("pending", "duplicate"):
        assert (await client.post(path + "/manual", headers=user, json=data)).json()[
            "result"
        ] == expected
    data["text"] += "；验证码"
    assert (await client.post(path + "/manual", headers=user, json=data)).json()[
        "result"
    ] == "filtered"
    items = (await client.get(path + "/inbox", headers=user)).json()
    assert len(items) == 2 and all(i["split"] and not i["clear"] for i in items)
    row = next(i for i in items if i["repeat_rule"] == "daily")
    assert (
        await client.post(
            path + "/inbox/" + str(row["id"]),
            headers=user,
            json=dict(action="accept", repeat_rule="daily"),
        )
    ).status_code == 200
    tasks = (await client.get("/api/v1/tasks", headers=user)).json()
    assert tasks["total"] == 1 and tasks["items"][0]["repeat_rule"] == "daily"


async def test_relative_review_and_independent_plan(client):
    now = datetime.fromisoformat("2028-01-01T23:45:00+08:00")
    draft = extract("请半小时后提交作业", now)
    assert extract("请二十五分钟后参加会议", now)["due_date"] == "2028-01-02T00:10:00+08:00"
    assert draft["category"] == "作业" and not draft["clear"]
    assert draft["due_date"] == "2028-01-02T00:15:00+08:00"
    assert extract("请明天30分钟后开会", now)["due_date"] is None
    user = await register_and_login(client)
    path = "/api/v1/qq"
    data = dict(source="样例组", received_at=now.isoformat(), text="请半小时后提交作业")
    (await client.post(path + "/manual", headers=user, json=data)).raise_for_status()
    [row] = (await client.get(path + "/inbox", headers=user)).json()
    decision = dict(action="accept", due_date=draft["due_date"], planned_date="2028-01-01", reminder_minutes=10)
    (await client.post(f"{path}/inbox/{row['id']}", headers=user, json=decision)).raise_for_status()
    [task] = (await client.get("/api/v1/tasks", headers=user)).json()["items"]
    assert task["reminder_minutes"] == 10
    assert task["planned_date"] == "2028-01-01" and task["tags"] == ["QQ", "作业"]
