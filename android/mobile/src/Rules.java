package local.taskflow.mobile;

import java.time.*;
import java.util.regex.*;
import org.json.*;

/** Device-only counterpart of app/services/qq.py. No network or Android dependencies. */
final class Rules {
    static final ZoneOffset CHINA = ZoneOffset.ofHours(8);
    private static final Pattern ACTION = Pattern.compile(
        "提交|交上|上交|交作业|完成|准备|汇报|参加|开会|会议|发送|发给|发我|整理|填写|报名|上传|更新|修改|处理|回复|确认|检查|打印|带上|预约|记得|需要你|请你|麻烦|截止|签到|打卡|领取|归还|复习|延期|取消|改到|改为|审批|签字|补交|值班" +
        "|交表|交材料|交报告|交费|交钱|交稿|写完|写一份|填表|填一下|填好|填报|上报|报送|收集|汇总|统计|登记|录入|核对|核实|核查|校对|修正|改一下|完善|优化|修复|测试|部署|上线|发布|设计|制作|编写|撰写|翻译|预习|背诵|抄写|阅读|答辩|演示|培训|面试|参会|参赛|集合|开班会|开组会|到场|到岗|返校|返岗|出席|签收|盖章|缴费|报销|报到|取件|取快递|寄出|寄给|带来|带过来|带一下|发一下|发过来|发一份|转交|下载|联系|通知大家|安排一下|跟进|落实|采购|订票|预订|拍照|扫描|考勤|接龙|排班|布置|复印|备份|补齐|补充|打包|反馈|审核|交付");
    private static final Pattern HINT = Pattern.compile(
        "帮我|帮忙|帮个忙|劳烦|请(?:各位|同学|大家|于|在|把|将|尽量|按时|明天|今天|后天|今晚|明晚)|去一趟|来一趟|看一眼|跑一趟|有空.{0,10}(?:帮|看|把|去|来)|抽空|考试|上课|班会|组会|开题|交图|策划|修订|参加|报备|对接|协助|发下|传下|交下|辛苦.{0,10}(?:下|把|将)|务必|必须|尽快|待办|作业|任务[:：]|截止|限时|最晚|截至|务请|别忘|不要忘|(?:发|交|给|带|取|拿|写|做|填|查|改|看|拷|传|买|去).{0,12}(?:一下|一份|给我|给老师|过来|到群里)|(?:点|分|\\d|明天|今天|今晚|后天|周[一二三四五六日天])(?:之|以)?前.{1,30}|\\b(?:ddl|deadline|todo)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern SENSITIVE = Pattern.compile(
        "验证码|动态码|密码|口令|支付码|登录码|二次验证|verification code|OTP", Pattern.CASE_INSENSITIVE);
    private static final Pattern UNCERTAIN = Pattern.compile(
        "延期|改到|改为|调整|取消|不用|无需|不要|不必|没有|已提交|已完成|已经|收到|转发|吗|[?？]|待定|可能|如果|或者|…|\\.{3}|[;；\\n]|我来|我会|我负责|他负责|她负责|提醒一下|不需要|不再|暂缓|暂停|未定|是否|改期|改成|别再|作废|撤回|下次|推迟|不交|免交|请假|以往|原定|左右|大概|暂定|不提交|别交|不参加|不去|已发|已交|已处理|别发|禁止|不允许|不用再|请勿|不用了|[点時]一刻|点三刻");
    private static final Pattern REQUEST = Pattern.compile("请|记得|务必|必须|麻烦|截止");
    private static final Pattern HIGH = Pattern.compile("紧急|务必|尽快|重要|特急");
    private static final Pattern DATE = Pattern.compile(
        "今天|明天|后天|今晚|明晚|每天|(?:\\d{1,2}|[一二两三四五六七八九十])天(?:后|内)|(?:本|这|下|每)?(?:周|星期)[一二三四五六日天]|(?:(\\d{4})年)?(\\d{1,2})月(\\d{1,2})[日号]");
    private static final Pattern CLOCK = Pattern.compile(
        "(凌晨|上午|中午|下午|晚上|晚)?\\s*(\\d{1,2}|[零一二两三四五六七八九十]{1,3})(?:点(半|\\d{1,2}分?)?|[:：](\\d{2}))(?!\\d)");

    private static LocalDate date(Matcher date, LocalDate today) {
        String value = date.group();
        if (value.endsWith("天后") || value.endsWith("天内"))
            return today.plusDays(hour(value.substring(0, value.length()-2)));
        if (value.contains("月")) {
            int year = date.group(1) == null ? today.getYear() : Integer.parseInt(date.group(1));
            return LocalDate.of(year, Integer.parseInt(date.group(2)), Integer.parseInt(date.group(3)));
        }
        if (value.contains("周") || value.contains("星期")) {
            int weekday = "一二三四五六日".indexOf(value.replace('天', '日').charAt(value.length()-1)) + 1;
            int shift = weekday - today.getDayOfWeek().getValue();
            if (value.startsWith("下") || (shift < 0 && (value.startsWith("周") || value.startsWith("星期") || value.startsWith("每"))))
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

    private static final Pattern RELATIVE = Pattern.compile(
        "(?<![0-9.零一二两三四五六七八九十百])(?:半个?小时|([0-9]{1,3}|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])个?(分钟|小时))(?:后|内)");

    private static int quantity(String number) {
        int ten = number.indexOf('十');
        if (ten < 0) return hour(number);
        int tens = ten == 0 ? 1 : hour(number.substring(0, ten));
        return tens * 10 + (ten + 1 == number.length() ? 0 : hour(number.substring(ten + 1)));
    }

    static String category(String title) {
        if (title.matches(".*(考试|测验|期中|期末).*")) return "考试";
        if (title.matches(".*(作业|实验报告|习题).*")) return "作业";
        if (title.matches(".*(会议|开会|组会|班会|例会).*")) return "会议";
        if (title.matches(".*(活动|比赛|团建|志愿者).*")) return "活动";
        return "";
    }

    private static boolean schedule(String text, OffsetDateTime now, JSONObject draft) throws JSONException {
        Matcher days = DATE.matcher(text), times = CLOCK.matcher(text);
        boolean dated = days.find(), timed = times.find();
        Matcher relative = RELATIVE.matcher(text);
        if (relative.find()) {
            if (dated || timed || RELATIVE.matcher(text).find(relative.end())) return false;
            int delta = relative.group(1) == null ? 30 : quantity(relative.group(1)) *
                ("小时".equals(relative.group(2)) ? 60 : 1);
            if (delta > 0 && delta <= 10080) {
                OffsetDateTime limit = now.plusMinutes(delta).withSecond(0).withNano(0);
                draft.put("planned_date", limit.toLocalDate().toString()).put("due_date", limit.toInstant().toString());
            }
            return false;
        }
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
        if (dated && !due.isAfter(now) && (text.contains("每天") || text.contains("每周") || text.contains("每星期"))) {
            due = due.plusDays(text.contains("每天") ? 1 : 7);
            day = due.toLocalDate();
        }
        draft.put("planned_date", day.toString()).put("due_date", due.toInstant().toString());
        return dated && due.isAfter(now) && (part != null || evening || times.group(4) != null || h > 12);
    }

    static boolean candidate(String text) {
        return text.length() <= 2000 && (ACTION.matcher(text).find() || HINT.matcher(text).find()
            || (DATE.matcher(text).find() && CLOCK.matcher(text).find()));
    }

    static JSONObject extract(String text, Instant received) throws JSONException {
        return extract(text, received, null);
    }

    static JSONObject extract(String text, Instant received, JSONArray keywords) throws JSONException {
        if (text.isEmpty() || text.length() > 2000 || SENSITIVE.matcher(text).find()) return null;
        boolean action = ACTION.matcher(text).find();
        boolean scheduled = DATE.matcher(text).find() && CLOCK.matcher(text).find();
        if (!action && !scheduled && !HINT.matcher(text).find()) {
            boolean matched = false;
            if (keywords != null) {
                for (int i = 0; i < keywords.length(); i++)
                    if (text.contains(keywords.getString(i))) { matched = true; break; }
            }
            if (!matched) return null;
        }
        JSONObject draft = new JSONObject().put("planned_date", JSONObject.NULL).put("due_date", JSONObject.NULL);
        boolean clear = false;
        try {
            clear = schedule(text, received.atOffset(CHINA), draft);
        } catch (DateTimeException | NumberFormatException ignored) {
            // Invalid dates or times must be reviewed.
        }
        String title = text;
        boolean uncertain = RELATIVE.matcher(text).find() || text.length() > 180 || UNCERTAIN.matcher(text).find();
        if (text.contains("每天") || text.contains("每周") || text.contains("每星期") ||
                text.contains("天内") || text.contains("天后")) clear = false;
        if (!uncertain && !draft.isNull("planned_date")) {
            if (text.contains("每天")) draft.put("repeat_rule", "daily");
            else if (Pattern.compile("每(?:周|星期)[一二三四五六日天]").matcher(text).find())
                draft.put("repeat_rule", "weekly");
            title = DATE.matcher(title).replaceAll("");
            if (!draft.isNull("due_date")) title = CLOCK.matcher(title).replaceAll("");
            title = title.replaceFirst("^(?:请大家|请你|请|麻烦你|记得|务必|在|之前|以前|前|于|[，,：:\\s])+", "");
        }
        title = title.replaceAll("\\s+", " ").replaceAll("^[ ，。！!、]+|[ ，。！!、]+$", "");
        if (title.isEmpty()) title = text;
        if (title.length() > 200) title = title.substring(0, Character.isHighSurrogate(title.charAt(199)) ? 199 : 200);
        return draft.put("category", category(title)).put("title", title).put("priority", HIGH.matcher(text).find() ? "high" : "medium")
            .put("clear", action && clear && !uncertain && REQUEST.matcher(text).find());
    }
}
