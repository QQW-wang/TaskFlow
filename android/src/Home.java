package local.taskflow.qq;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import org.json.*;

public class Home extends Activity {
    private LinearLayout root;
    private EditText code;
    private TextView status;
    private SharedPreferences prefs;

    private TextView label(String text,int size){
        TextView view=new TextView(this);
        view.setText(text); view.setTextSize(size);view.setTextColor(Color.rgb(38,39,79));
        view.setPadding(0,20,0,20);root.addView(view);return view;
    }
    private void button(String title, View.OnClickListener action){
        Button b=new Button(this);
        b.setText(title);b.setOnClickListener(action);root.addView(b);
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        prefs=Bridge.prefs(this);
        ScrollView page=new ScrollView(this);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);
        root.setPadding(pad,pad*2,pad,pad*2);page.addView(root);setContentView(page);
        label("TaskFlow  /  QQ",26);
        label("电脑运行 start-phone.cmd，连接同一 Wi-Fi。在智能收件箱生成安卓配对码。",16);
        code=new EditText(this);code.setSingleLine(true);code.setHint("粘贴安卓配对码");
        code.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        code.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        root.addView(code);
        button("验证电脑并配对",v->connect());
        label("通知使用权覆盖其他应用。助手仅处理官方 QQ 的新通知，按标题精确匹配，将白名单聊天的通知文本经加密发到配对电脑。没有网络时仅在内存中短暂重试。",15);
        button("打开系统通知使用权设置",v->{
            try { startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
            catch(ActivityNotFoundException e){status.setText("请手动在系统设置中查找通知使用权");}
        });
        button("查看同步状态",v->refresh());
        button("停止同步并清除本机配对",v->{prefs.edit().clear().apply();refresh();});
        status=label("",15);refresh();
    }
    @Override public void onResume(){super.onResume();refresh();}
    private void refresh(){
        boolean access=getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(new ComponentName(this,Listener.class));
        status.setText((access?"系统通知权限已开启":"尚未开启系统通知权限")+"\n"+prefs.getString("status","未配对"));
    }
    private void connect(){
        String value=code.getText().toString().trim();
        if(value.isEmpty())value=prefs.getString("code","");
        final String key=value;
        code.setText("");status.setText("正在验证电脑…");
        Bridge.worker.execute(()->{
            try{
                JSONObject reply=Bridge.request(key,"heartbeat",new JSONObject());
                if(!"android".equals(reply.getString("kind")))throw new SecurityException();
                String names=reply.getJSONArray("sources").toString();
                String account=reply.getString("account");
                runOnUiThread(()->{
                    if(isFinishing()||isDestroyed())return;
                    new AlertDialog.Builder(this).setTitle("确认接收账号和聊天范围")
                        .setMessage(account+"\n"+names+"\n变更来源后请重新配对。")
                        .setPositiveButton("允许同步",(d,i)->{
                            prefs.edit().putString("code",key).putString("names",names)
                            .putString("status","已配对 · "+account+"，等待匹配的 QQ 通知").apply();refresh();
                        }).setNegativeButton("取消",null).show();
                });
            }catch(Exception e){runOnUiThread(()->status.setText("验证失败。请检查配对码、同一局域网、电脑服务与防火墙。"));}
        });
    }
}
