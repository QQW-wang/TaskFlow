from datetime import datetime, timezone
from ipaddress import ip_address
from app.mobile import certificate
from app.services.qq import extract
from tests.utils import register_and_login

API = "/api/v1/qq"
TASKS = "/api/v1/tasks"


def event(text="请务必在明天下午三点前提交实验报告", source="实验群"):
    return {
        "text": text,
        "source": source,
        "received_at": datetime.now(timezone.utc).isoformat(),
    }


async def pair(client, auth, kind="windows"):
    result = await client.post(API + "/pair?kind=" + kind, headers=auth)
    assert result.status_code == 200, result.text
    return {"X-TaskFlow-Device": result.json()["token"].split("|")[-1]}


async def test_qq_isolation_and_confirmation(client):
    a = await register_and_login(client)
    b = await register_and_login(client, email="other@example.org", username="other")
    assert (await client.post(API + "/pair", headers=a)).status_code == 409
    await client.put(API + "/settings", headers=a, json={"sources": ["实验群"]})
    device = await pair(client, a)
    assert (await client.get(TASKS, headers=device)).status_code == 401
    assert (await client.post(API + "/heartbeat", headers=device)).json()[
        "sources"
    ] == ["实验群"]
    assert (
        await client.post(API + "/events", headers=device, json=event(source="实验群2"))
    ).status_code == 403
    for text in ["晚上吃饭", "请提交验证码 123456"]:
        assert (
            await client.post(API + "/events", headers=device, json=event(text))
        ).json()["result"] == "filtered"
    assert (await client.post(API + "/events", headers=device, json=event())).json()[
        "result"
    ] == "pending"
    assert (await client.get(TASKS, headers=a)).json()["total"] == 0
    assert (await client.get(API + "/inbox", headers=b)).json() == []
    item = (await client.get(API + "/inbox", headers=a)).json()[0]
    assert item["title"] == "提交实验报告" and item["priority"] == "high"
    url = API + "/inbox/" + str(item["id"])
    data = {"action": "accept", "title": "实验报告终稿"}
    assert (await client.post(url, headers=b, json=data)).status_code == 404
    assert (await client.post(url, headers=a, json=data)).status_code == 200
    assert (await client.post(url, headers=a, json=data)).status_code == 404
    tasks = (await client.get(TASKS, headers=a)).json()
    assert tasks["total"] == 1 and tasks["items"][0]["title"] == data["title"]
    assert (await client.get(TASKS, headers=b)).json()["total"] == 0
    await client.delete(API + "/pair", headers=a)
    assert (
        await client.post(API + "/events", headers=device, json=event())
    ).status_code == 401


async def test_multi_device_and_manual(client, monkeypatch):
    monkeypatch.setenv("TF_MOBILE_IP", "192.168.1.10")
    monkeypatch.setenv("TF_MOBILE_PIN", "1" * 64)
    a = await register_and_login(client)
    await client.put(
        API + "/settings", headers=a, json={"sources": ["实验群"], "mode": "smart"}
    )
    first = await pair(client, a)
    other = await pair(client, a, "android")
    win = await pair(client, a)
    assert (await client.post(API + "/heartbeat", headers=first)).status_code == 401
    assert (await client.post(API + "/events", headers=win, json=event())).json()[
        "result"
    ] == "automatic"
    assert (await client.post(API + "/events", headers=other, json=event())).json()[
        "result"
    ] == "duplicate"
    assert (await client.get(TASKS, headers=a)).json()["total"] == 1
    await client.delete(API + "/pair?kind=windows", headers=a)
    assert (await client.post(API + "/heartbeat", headers=other)).json()[
        "kind"
    ] == "android"
    msg = event("请取消明天15:30的会议")
    assert (await client.post(API + "/events", headers=other, json=msg)).json()[
        "result"
    ] == "pending"
    item = (await client.get(API + "/inbox", headers=a)).json()[0]
    assert (
        await client.post(
            API + f"/inbox/{item['id']}", headers=a, json={"action": "ignore"}
        )
    ).status_code == 200
    assert len((await client.get(API + "/inbox", headers=a)).json()) == 1
    assert (
        await client.post(API + "/manual", headers=a, json=event("请明天16:30提交其他材料"))
    ).json()["result"] == "pending"
    await client.put(API + "/settings", headers=a, json={"sources": []})
    assert (await client.post(API + "/heartbeat", headers=other)).status_code == 401


def test_date_rules():
    now = datetime.fromisoformat("2026-12-17T16:00:00+08:00")
    assert extract("请大家本周五下午五点前提交报告", now)["due_date"] == "2026-12-18T17:00:00+08:00"
    assert extract("请在下周一上午九点半参加会议", now)["due_date"] == "2026-12-21T09:30:00+08:00"
    for text in (
        "请明天三点开会",
        "请今天15:00提交报告",
        "请明天15:00开会吗",
        "请大家2月31日参加会议",
        "请今天和明天完成报告",
    ):
        assert not extract(text, now)["clear"]


def test_certificate_pinning(tmp_path):
    current = certificate(tmp_path, ip_address("192.168.10.10"))
    assert certificate(tmp_path, ip_address("192.168.10.10")) == current
    assert certificate(tmp_path, ip_address("192.168.10.11")) != current
