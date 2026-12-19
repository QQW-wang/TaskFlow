package local.taskflow.mobile;

import java.time.*;
import java.util.regex.*;
import org.json.*;

/** Device-only counterpart of app/services/qq.py. No network or Android dependencies. */
final class Rules {
    static final ZoneOffset CHINA = ZoneOffset.ofHours(8);
    private static final Pattern ACTION = Pattern.compile(
        "提交|交上|上交|交作业|完成|准备|汇报|参加|开会|会议|发送|发给|发我|整理|填写|报名|上传|更新|修改|处理|回复|确认|检查|打印|带上|预约|记得|需要你|请你|麻烦|截止|签到|打卡|领取|归还|复习|延期|取消|改到|改为|审批|签字|补交|值班");
    private static final Pattern SENSITIVE = Pattern.compile(
        "验证码|动态码|密码|口令|支付码|登录码|二次验证|verification code|OTP", Pattern.CASE_INSENSITIVE);
    private static final Pattern UNCERTAIN = Pattern.compile(
        "延期|改到|改为|调整|取消|不用|无需|不要|不必|没有|已提交|已完成|已经|收到|转发|吗|[?？]|待定|可能|如果|或者|…|\\.{3}|[;；\\n]|我来|我会|我负责|他负责|她负责|提醒一下|不需要|不再|暂缓|暂停|未定|是否|改期|改成|别再|作废|撤回|下次|推迟|不交|免交|请假|以往|原定|左右|大概|暂定|不提交|别交|[点時]一刻|点三刻");
    private static final Pattern REQUEST = Pattern.compile("请|记得|务必|必须|麻烦|截止");
    private static final Pattern HIGH = Pattern.compile("紧急|务必|尽快|重要|特急");
    private static final Pattern DATE = Pattern.compile(
        "今天|明天|后天|今晚|明晚|(?:本|这|下)?(?:周|星期)[一二三四五六日天]|(?:(\\d{4})年)?(\\d{1,2})月(\\d{1,2})[日号]");
    private static final Pattern CLOCK = Pattern.compile(
        "(凌晨|上午|中午|下午|晚上|晚)?\\s*(\\d{1,2}|[零一二两三四五六七八九十]{1,3})(?:点(半|\\d{1,2}分?)?|[:：](\\d{2}))(?!\\d)");

    private static LocalDate date(Matcher date, LocalDate today) {
        String value = date.group();
        if (value.contains("月")) {
            int year = date.group(1) == null ? today.getYear() : Integer.parseInt(date.group(1));
            return LocalDate.of(year, Integer.parseInt(date.group(2)), Integer.parseInt(date.group(3)));
        }
        if (value.contains("周") || value.contains("星期")) {
            int weekday = "一二三四五六日".indexOf(value.replace('天', '日').charAt(value.length()-1)) + 1;
            int shift = weekday - today.getDayOfWeek().getValue();
            if (value.startsWith("下") || (shift < 0 && (value.startsWith("周") || value.startsWith("星期"))))
                shift += 7;
            return today.plusDays(shift);
        }
        return today.plusDays(value.startsWith("明") ? 1 : value.equals("后天") ? 2 : 0);
    }

    private static int hour(String value) {
        if (value.equals("两")) return 2;
        if (value.equals("十一")) return 11;
        if (value.equals("十二")) return 12;
        int i = "零一二三四五六七八九十".indexOf(value);
        return i >= 0 && value.length() == 1 ? i : Integer.parseInt(value);
    }

    private static boolean schedule(String text, OffsetDateTime now, JSONObject draft) throws JSONException {
        Matcher days = DATE.matcher(text), times = CLOCK.matcher(text);
        boolean dated = days.find(), timed = times.find();
        LocalDate day = dated ? date(days, now.toLocalDate()) : now.toLocalDate();
        if ((dated && days.find()) || (timed && CLOCK.matcher(text).find(times.end()))) return false;
        if (dated) draft.put("planned_date", day.toString());
        if (!timed) return false;
        String part = times.group(1), m = times.group(3);
        int h = hour(times.group(2));
        int minute = times.group(4) != null ? Integer.parseInt(times.group(4))
            : m == null ? 0 : m.equals("半") ? 30 : Integer.parseInt(m.replace("分", ""));
        boolean evening = text.contains("今晚") || text.contains("明晚");
        if (evening || "中午".equals(part) || "下午".equals(part) || "晚上".equals(part) || "晚".equals(part)) {
            if (h < 12) h += 12;
        } else if ("凌晨".equals(part) && h == 12) h = 0;
        OffsetDateTime due = day.atTime(h, minute).atOffset(CHINA);
        draft.put("planned_date", day.toString()).put("due_date", due.toInstant().toString());
        return dated && due.isAfter(now) && (part != null || evening || times.group(4) != null || h > 12);
    }

    static JSONObject extract(String text, Instant received) throws JSONException {
        if (text.length() > 2000 || SENSITIVE.matcher(text).find() || !ACTION.matcher(text).find())
            return null;
        JSONObject draft = new JSONObject().put("planned_date", JSONObject.NULL).put("due_date", JSONObject.NULL);
        boolean clear = false;
        try {
            clear = schedule(text, received.atOffset(CHINA), draft);
        } catch (DateTimeException | NumberFormatException ignored) {
            // Invalid dates or times must be reviewed.
        }
        String title = text;
        boolean uncertain = text.length() > 180 || UNCERTAIN.matcher(text).find();
        if (!uncertain && !draft.isNull("planned_date")) {
            title = DATE.matcher(title).replaceAll("");
            if (!draft.isNull("due_date")) title = CLOCK.matcher(title).replaceAll("");
            title = title.replaceFirst("^(?:请大家|请你|请|麻烦你|记得|务必|在|之前|以前|前|于|[，,：:\\s])+", "");
        }
        title = title.replaceAll("\\s+", " ").replaceAll("^[ ，。！!、]+|[ ，。！!、]+$", "");
        if (title.isEmpty()) title = text;
        if (title.length() > 200) title = title.substring(0, Character.isHighSurrogate(title.charAt(199)) ? 199 : 200);
        return draft.put("title", title).put("priority", HIGH.matcher(text).find() ? "high" : "medium")
            .put("clear", clear && !uncertain && REQUEST.matcher(text).find());
    }
}
