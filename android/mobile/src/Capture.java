package local.taskflow.mobile;

import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;
import org.json.*;

/** One notification snapshot. Its conversation comes only from Android's title fields. */
final class Capture {
    private static final String COUNT = "[\\[【(（]\\s*\\d+\\+?\\s*条(?:新|未读)?(?:消息|信息)?\\s*[\\]】)）]";
    private static final Pattern DECORATION = Pattern.compile("^" + COUNT + "\\s*|\\s*" + COUNT + "$");
    private static final Pattern GENERIC = Pattern.compile("(?i)(?:手机)?QQ(?:消息|通知)?|新消息|\\d+条新消息");
    private static final Pattern INVISIBLE = Pattern.compile("[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]");

    static String clean(String s) { return INVISIBLE.matcher(s).replaceAll("").trim(); }
    static String stripCount(String s) { return DECORATION.matcher(clean(s)).replaceAll("").trim(); }
    static boolean generic(String s) {
        String name = stripCount(s);
        return name.isEmpty() || GENERIC.matcher(name).matches();
    }

    final String title;
    final long posted;
    final List<String> texts = new ArrayList<>();
    final List<Long> times = new ArrayList<>();
    boolean lines;
    int createdTasks;
    private boolean matched;
    private int pending, duplicates;

    /** Volatile, user-initiated counters. No sender, message or notification ID is retained. */
    static final class Probe {
        private static final long WINDOW = 300000L;
        private long start = -1, generation;
        private int callbacks, empty, automatic, pending, duplicates, ignored, disconnects;

        synchronized void reset(boolean enable, long now) {
            generation++;
            start = enable ? now : -1;
            callbacks = empty = automatic = pending = duplicates = ignored = disconnects = 0;
        }
        synchronized long ticket(long now) {
            return start >= 0 && now >= start && now - start < WINDOW ? generation : -1;
        }
        synchronized void record(long ticket, Capture batch) {
            if (ticket != generation || start < 0 || !batch.matched) return;
            callbacks++;
            if (batch.texts.isEmpty()) empty++;
            automatic += batch.createdTasks;
            pending += batch.pending;
            duplicates += batch.duplicates;
            ignored += batch.texts.size() - batch.createdTasks - batch.pending - batch.duplicates;
        }
        synchronized void disconnected(long now) {
            if (ticket(now) >= 0) disconnects++;
        }
        synchronized JSONObject status(boolean granted, long now) throws JSONException {
            if (start < 0) return null;
            if (!granted || now < start || now - start >= WINDOW * 2) {
                reset(false, now);
                return null;
            }
            return new JSONObject().put("seconds", Math.max(0, (WINDOW - (now - start) + 999) / 1000))
                .put("callbacks", callbacks).put("empty", empty).put("automatic", automatic)
                .put("pending", pending).put("duplicates", duplicates).put("ignored", ignored)
                .put("disconnects", disconnects);
        }
    }

    Capture(String title, long posted) {
        this.title = clean(title);
        this.posted = posted;
    }

    void add(String text, long timestamp) {
        if (text == null || text.length() > 2000 || text.trim().isEmpty()) return;
        texts.add(text.trim());
        times.add(timestamp > 0 ? timestamp : posted);
    }

    void expanded(String text) {
        if (text == null || text.isEmpty()) return;
        String[] parts = text.split("\\r?\\n");
        if (parts.length > 1) {
            int actions = 0;
            for (String part : parts) if (Rules.candidate(part)) actions++;
            if (actions > 1) {
                lines = true;
                for (String part : parts) add(part, 0);
                return;
            }
        }
        add(text, 0);
    }

    interface Reader { void load(Capture capture); }

    String process(Store store, Reader reader) throws JSONException {
        matched = false;
        int old = 0;
        pending = duplicates = createdTasks = 0;
        JSONObject config = Inbox.settings(store);
        if (config.getJSONArray("sources").length() == 0) return "尚未添加聊天";
        if (generic(title)) return "缺少具体聊天标题";
        String source = Inbox.allowed(config, title) ? title : stripCount(title);
        if (!Inbox.allowed(config, source)) return "聊天标题未匹配";
        matched = true;
        JSONObject since = config.optJSONObject("since");
        long start = since == null ? 0 : since.optLong(source);
        reader.load(this);
        if (texts.isEmpty()) return "未收到可读取的正文";
        for (int i = 0; i < texts.size(); i++) {
            long when = times.get(i);
            if (when < start) { old++; continue; }
            String body = texts.get(i);
            String result = Inbox.ingest(store, config, source, body, Instant.ofEpochMilli(when),
                false, lines && i < texts.size() - 1);
            switch (result) {
                case "pending": pending++; break;
                case "automatic": createdTasks++; break;
                case "duplicate": duplicates++; break;
            }
        }
        if (createdTasks + pending > 0) return "已创建 " + createdTasks + " 项，待确认 " + pending + " 条消息";
        if (old == texts.size()) return "已跳过添加聊天之前的消息";
        if (duplicates > 0) return "已跳过重复消息";
        return "未匹配任务，或内容已过滤";
    }
}
