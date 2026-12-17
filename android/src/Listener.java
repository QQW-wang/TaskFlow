package local.taskflow.qq;

import android.app.Notification;
import android.content.SharedPreferences;
import android.service.notification.*;
import org.json.*;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public final class Listener extends NotificationListenerService {
    private static final AtomicInteger pending = new AtomicInteger();

    @Override public void onNotificationPosted(StatusBarNotification post){
        if(!"com.tencent.mobileqq".equals(post.getPackageName()))return;
        SharedPreferences prefs=Bridge.prefs(this);
        String code=prefs.getString("code","");
        if(code.isEmpty())return;
        Notification n=post.getNotification();
        if((n.flags & (Notification.FLAG_GROUP_SUMMARY|Notification.FLAG_ONGOING_EVENT))!=0)return;
        try{
            String title=n.extras.getCharSequence(Notification.EXTRA_TITLE,"").toString().trim();
            if(!Bridge.allowed(new JSONArray(prefs.getString("names","[]")),title)){
                prefs.edit().putString("status","检测到 QQ 通知，标题未匹配").apply();return;
            }
            String text=n.extras.getCharSequence(Notification.EXTRA_TEXT,"").toString().trim();
            if(text.isEmpty()||text.length()>2000||text.matches("(?is).*(验证码|动态码|密码|口令|支付码|登录码|二次验证|OTP\\b|verification code).*"))return;
            JSONObject payload=new JSONObject().put("source",title).put("text",text)
                .put("received_at",Instant.ofEpochMilli(post.getPostTime()).toString());
            if(pending.incrementAndGet()>30){pending.decrementAndGet();return;}
            Bridge.worker.execute(()->deliver(prefs,code,payload,0));
        }catch(Exception ignored){ /* Skip unsupported notification layouts. */ }
    }
    private static void deliver(SharedPreferences prefs,String code,JSONObject body,int attempt){
        if(!code.equals(prefs.getString("code",""))){pending.decrementAndGet();return;}
        String status;
        try {
            String result=Bridge.request(code,"events",body).getString("result");
            status="automatic".equals(result)?"已自动建任务":"pending".equals(result)?"等待电脑确认":
                "duplicate".equals(result)?"重复消息已跳过":"已过滤";
        }catch(SecurityException e){status="配对已失效，请重新配对";}
        catch(Exception e){
            if(attempt<10){
                Bridge.worker.schedule(()->deliver(prefs,code,body,attempt+1),60,TimeUnit.SECONDS);
                if(code.equals(prefs.getString("code","")))prefs.edit().putString("status","连接失败，一分钟后重试").apply();
                return;
            }
            status="重试超时，请手动导入";
        }
        pending.decrementAndGet();
        if(code.equals(prefs.getString("code","")))prefs.edit().putString("status",status).apply();
    }
}
