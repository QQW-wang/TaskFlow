"""Identical batch scheduling contracts on the desktop and the offline Java store."""
import copy

import pytest
from tests.mobile_store import phone  # noqa: F401
from tests.utils import create_task, register_and_login


def slot(date, start=None, minutes=30, alerts=None):
    schedule = None if not start else dict(start=start, minutes=minutes, alerts=alerts or [])
    return dict(planned_date=date, schedule=schedule)


def change(task, target):
    return dict(
        id=task["id"], due_date=task.get("due_date"),
        before=dict(planned_date=task.get("planned_date"), schedule=task.get("schedule")),
        after=target,
    )


def reverse(batch):
    return [dict(c, before=c["after"], after=c["before"]) for c in batch]


async def test_plan_desktop(client):
    user = await register_and_login(client)
    other = await register_and_login(client, email="second@demo.com", username="second")
    path = "/api/v1/tasks"
    a = await create_task(client, user, title="复习")
    b = await create_task(client, user, title="演示", due_date="2029-02-02T14:00:00Z",
                          reminder_minutes=10, schedule=dict(start=None, minutes=30, alerts=[0]))
    await create_task(client, user, **slot("2029-02-01", "23:45", 45))
    batch = [change(a, slot("2029-02-02", "09:00")),
             change(b, slot("2029-02-02", "09:30", alerts=[0]))]

    async def send(rows, auth=user):
        return await client.post(path + "/plan", headers=auth, json=dict(changes=rows))

    assert (await send(batch, other)).status_code == 409
    assert (await send([batch[0], batch[0]])).status_code == 422
    for start in ("00:15", "09:20"):
        invalid = copy.deepcopy(batch)
        invalid[1]["after"]["schedule"]["start"] = start
        assert (await send(invalid)).status_code == 409
        assert (await client.get(path + "/" + str(a["id"]), headers=user)).json()["schedule"] is None
    bad = copy.deepcopy(batch)
    bad[1]["after"]["schedule"]["alerts"] = []
    assert (await send(bad)).status_code == 422
    assert (await send(batch)).json() == {"changed": 2}
    assert (await send(batch)).status_code == 409
    assert (await send(reverse(batch))).json() == {"changed": 2}
    row = (await client.get(path + "/" + str(b["id"]), headers=user)).json()
    for field in ("schedule", "planned_date", "due_date", "reminder_minutes", "status"):
        assert row[field] == b[field]
    await client.patch(path + "/" + str(b["id"]), headers=user, json={"status":"done"})
    assert (await send(batch)).status_code == 409


def test_plan_android(phone):
    a = phone("/tasks", "POST", title="复习")
    b = phone("/tasks", "POST", title="答辩", due_date="2029-02-02T14:00:00Z",
              reminder_minutes=10, schedule=dict(start=None, minutes=30, alerts=[0]))
    phone("/tasks", "POST", title="固定时段", **slot("2029-02-01", "23:45", 45))
    batch = [change(a, slot("2029-02-02","09:00")),
             change(b, slot("2029-02-02","09:30",alerts=[0]))]
    def send(rows):
        return phone("/tasks/plan", "POST", changes=rows)
    before = phone("/tasks")
    for start in ("00:15", "09:20"):
        invalid = copy.deepcopy(batch)
        invalid[1]["after"]["schedule"]["start"] = start
        with pytest.raises(AssertionError):
            send(invalid)
        assert phone("/tasks") == before
    assert send(batch) == {"changed": 2}
    with pytest.raises(AssertionError):
        send(batch)
    assert send(reverse(batch)) == {"changed": 2}
    assert phone("/tasks") == before
    phone("/tasks/"+str(b["id"]), "PATCH", due_date="2029-02-02T12:00:00Z")
    with pytest.raises(AssertionError):
        send(batch)
    assert phone("/tasks")[-1]["schedule"] is None
