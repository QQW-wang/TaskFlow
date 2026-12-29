"""Offline Chinese notification parsing. Unclear requests always need review."""
from datetime import datetime, timedelta, timezone
import re

CHINA = timezone(timedelta(hours=8))
DAYS = "一二三四五六日"
DATE = re.compile(
    r"(今天|明天|后天|今晚|明晚|每天|(?:\d{1,2}|[一二两三四五六七八九十])天(?:后|内)|(?:本|这|下|每)?(?:周|星期)[一二三四五六日天]|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号])"
)
CLOCK = re.compile(
    r"(凌晨|上午|中午|下午|晚上|晚)?\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})(?:点(半|[0-5]?\d分?)?|[:：]([0-5]\d))"
)
ACTION = re.compile(
    r"提交|交上|上交|交作业|完成|准备|汇报|参加|开会|会议|发送|发给|发我|整理|填写|报名|上传|更新|修改|处理|回复|确认|检查|打印|带上|预约|记得|需要你|请你|麻烦|截止|签到|打卡|领取|归还|复习|延期|取消|改到|改为|审批|签字|补交|值班"
)
SENSITIVE = re.compile(r"验证码|动态码|密码|口令|支付码|登录码|二次验证|verification code|OTP\b", re.I)
UNCERTAIN = re.compile(
    r"延期|改到|改为|调整|取消|不用|无需|不要|不必|没有|已提交|已完成|已经|收到|转发|吗|[?？]|待定|可能|如果|或者|…|\.{3}|[;；\n]|我来|我会|我负责|他负责|她负责|提醒一下|不需要|不再|暂缓|暂停|未定|是否|改期|改成|无需|别再|作废|撤回|下次|推迟|不交|免交|不用交|请假|以往|原定"
)
HOUR = {v: i for i, v in enumerate("零一二三四五六七八九十")}
HOUR.update({"两": 2, "十一": 11, "十二": 12})


RELATIVE = re.compile(
    r"(?<![0-9.零一二两三四五六七八九十百])(?:半个?小时|([0-9]{1,3}|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])个?(分钟|小时))(?:后|内)"
)


def category(title):
    for label, pattern in (
        ("考试", "考试|测验|期中|期末"),
        ("作业", "作业|实验报告|习题"),
        ("会议", "会议|开会|组会|班会|例会"),
        ("活动", "活动|比赛|团建|志愿者"),
    ):
        if re.search(pattern, title):
            return label
    return ""


def parse_date(text, now):
    dates = list(DATE.finditer(text))
    times = list(CLOCK.finditer(text))
    when = now.date()
    if len(dates) > 1 or len(times) > 1:
        return None, None, False
    try:
        relative = RELATIVE.findall(text)
        if relative:
            if dates or times or len(relative) != 1:
                return None, None, False
            number, unit = relative[0]
            if "十" in number:
                tens, ones = number.split("十")
                n = 10 * HOUR.get(tens, 1) + HOUR.get(ones, 0)
            else:
                n = int(number) if number.isdigit() else HOUR.get(number, 30)
            minutes = n * (60 if unit == "小时" else 1)
            if not 0 < minutes <= 10080:
                return None, None, False
            due = (now + timedelta(minutes=minutes)).replace(second=0, microsecond=0)
            return due.date().isoformat(), due.isoformat(), False
        if dates:
            value = dates[0].group()
            if value.endswith(("天后", "天内")):
                n = value[:-2]
                when += timedelta(days=int(n) if n.isdigit() else HOUR[n])
            elif "月" in value:
                *year, month, day = map(int, re.findall(r"\d+", value))
                when = when.replace(
                    year=year[0] if year else when.year, month=month, day=day
                )
            elif "周" in value or "星期" in value:
                shift = DAYS.index(value[-1].replace("天", "日")) - when.weekday()
                if value.startswith("下") or (
                    shift < 0 and value.startswith(("周", "星期", "每"))
                ):
                    shift += 7
                when += timedelta(days=shift)
            else:
                when += timedelta(days={"明天": 1, "明晚": 1, "后天": 2}.get(value, 0))
        if not times:
            return when.isoformat() if dates else None, None, False
        part, h, m, colon = times[0].groups()
        hour = int(h) if h.isdigit() else HOUR[h]
        minute = 30 if m == "半" else int(colon or (m or "0").rstrip("分"))
        if part in ("下午", "晚上", "晚", "中午") or re.search("今晚|明晚", text):
            if hour < 12:
                hour += 12
        elif part == "凌晨" and hour == 12:
            hour = 0
        due = datetime.combine(when, datetime.min.time(), tzinfo=CHINA).replace(
            hour=hour, minute=minute
        )
        if dates and dates[0].group().startswith("每") and due <= now:
            due += timedelta(days=1 if dates[0].group() == "每天" else 7)
            when = due.date()
        clear = bool(
            dates and (part or colon or hour > 12 or "晚" in text) and due > now
        )
        return when.isoformat(), due.isoformat(), clear
    except (ValueError, KeyError, OverflowError):
        return None, None, False


def split_drafts(text, received, original):
    parts = [part.strip() for part in re.split(r"[；;，,\n。]+", text) if part.strip()]
    if 2 <= len(parts) <= 6:
        drafts = [extract(part, received) for part in parts]
        if all(d and d["planned_date"] for d in drafts):
            return [dict(d, split=True, clear=False) for d in drafts]
    return [original]


def extract(text, received):
    text = text.strip()
    if not ACTION.search(text) or SENSITIVE.search(text):
        return None
    planned, due, clear = parse_date(text, received.astimezone(CHINA))
    uncertain = bool(UNCERTAIN.search(text) or RELATIVE.search(text)) or len(text) > 180
    title = text
    if not uncertain and planned:
        title = DATE.sub("", title)
        if due:
            title = CLOCK.sub("", title)
        title = re.sub(r"^(?:请大家|请你|请|麻烦你|记得|务必|在|之前|以前|前|于|[，,：:\s])+", "", title)
    title = re.sub(r"\s+", " ", title).strip(" ，。！!、") or text
    repeat = None
    if planned and not uncertain:
        if "每天" in text:
            repeat = "daily"
        elif re.search("每(?:周|星期)[一二三四五六日天]", text):
            repeat = "weekly"
    if repeat or re.search("天内|天后|每天|每周|每星期", text):
        clear = False
    return {
        "repeat_rule": repeat,
        "title": title[:200],
        "category": category(title[:200]),
        "priority": "high" if re.search("紧急|务必|尽快|重要|特急", text) else "medium",
        "planned_date": planned,
        "due_date": due,
        "clear": clear and not uncertain and bool(re.search("请|记得|务必|必须|麻烦|截止", text)),
    }
