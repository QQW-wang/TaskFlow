package local.taskflow.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Only user-selected documents. No file paths or storage permission exposed to the page. */
final class BackupFiles {
    private static final int OPEN=501, SAVE=502, TREE=503, APK=504, LIMIT=18*1024*1024;
    private static final Executor worker=Executors.newSingleThreadExecutor();
    private final Activity home;
    private String pending;

    BackupFiles(Activity home) { this.home=home; }

    void open(WebView web, String kind, String data) {
        if (pending != null) { finish(web,"请先完成上一次文件选择",""); return; }
        if ("tree".equals(kind) || "apk".equals(kind)) {
            boolean tree = "tree".equals(kind);
            Intent intent = new Intent(tree ? Intent.ACTION_OPEN_DOCUMENT_TREE : Intent.ACTION_OPEN_DOCUMENT);
            if (tree) intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION |
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            else intent.addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            pending="";
            try { home.startActivityForResult(intent,tree?TREE:APK); }
            catch (RuntimeException e) { pending=null; finish(web,"无法打开系统文件选择器",""); }
            return;
        }
        boolean read="read".equals(kind);
        Intent pick=new Intent(read ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_CREATE_DOCUMENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        boolean csv="csv".equals(kind);
        pick.setType(read ? "*/*" : csv ? "text/csv" : "application/octet-stream");
        if (!read) pick.putExtra(Intent.EXTRA_TITLE,"TaskFlow-"+System.currentTimeMillis()+(csv?".csv":".tfbackup"));
        pending=data;
        try { home.startActivityForResult(pick,read?OPEN:SAVE); }
        catch (RuntimeException e) { pending=null; finish(web,"无法打开系统文件选择器",""); }
    }

    void complete(WebView web, int code, int result, Intent data) {
        if (code!=OPEN && code!=SAVE && code!=TREE && code!=APK) return;
        String text=pending;
        pending=null;
        Uri uri=data==null?null:data.getData();
        if (result!=Activity.RESULT_OK || text==null || uri==null || !"content".equals(uri.getScheme())) {
            finish(web,"已取消文件操作","");
            return;
        }
        worker.execute(() -> {
            try {
                if (code==TREE) {
                    AutoBackup.choose(home,uri,data.getFlags());
                    finish(web,"","");
                    return;
                }
                if (code==APK) {
                    UpgradeReview review=UpdateFile.prepare(home,uri);
                    home.runOnUiThread(() -> reviewUpgrade(web,review));
                    return;
                }
                if (code==OPEN) {
                    try (InputStream in=home.getContentResolver().openInputStream(uri);
                         ByteArrayOutputStream out=new ByteArrayOutputStream()) {
                        byte[] buffer=new byte[8192];
                        int n;
                        while ((n=in.read(buffer))!=-1) {
                            if (out.size()+n>LIMIT) throw new IOException();
                            out.write(buffer,0,n);
                        }
                        String value=out.toString("UTF-8");
                        if (!value.startsWith("TFB1.")) throw new IOException();
                        finish(web,"",value);
                    }
                } else {
                    try (OutputStream out=home.getContentResolver().openOutputStream(uri,"wt")) {
                        out.write(text.getBytes(StandardCharsets.UTF_8));
                    }
                    finish(web,"","");
                }
            } catch (IllegalArgumentException e) {
                finish(web,code==APK && e.getMessage()!=null ? e.getMessage() : "文件或目录无效","");
            } catch (Exception e) { finish(web,code==APK?"安装包校验或备份失败，已停止更新":"文件操作失败，请检查格式、大小和存储权限",""); }
        });
    }

    private void reviewUpgrade(WebView web,UpgradeReview review) {
        if (home.isFinishing() || home.isDestroyed()) { review.cancel(); return; }
        Runnable cancel=() -> {
            review.cancel();
            finish(web,"","已取消升级，未创建快照");
        };
        try {
            new android.app.AlertDialog.Builder(home)
                .setTitle("核对 TaskFlow 升级")
                .setMessage(review.message)
                .setNegativeButton("取消",(dialog,which) -> cancel.run())
                .setOnCancelListener(dialog -> cancel.run())
                .setPositiveButton("备份并继续",(dialog,which) ->
                    worker.execute(() -> installUpgrade(web,review)))
                .show();
        } catch (RuntimeException e) { cancel.run(); }
    }

    private void installUpgrade(WebView web,UpgradeReview review) {
        try {
            Uri staged=UpdateFile.confirmed(home,review);
            home.runOnUiThread(() -> {
                if (home.isFinishing() || home.isDestroyed()) { review.staged.delete(); return; }
                try {
                    Intent install=new Intent(Intent.ACTION_VIEW).setDataAndType(staged,UpdateFile.MIME)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    home.startActivity(install);
                    finish(web,"","已校验安装包并创建升级前快照，请在系统安装器确认结果");
                } catch (RuntimeException e) {
                    review.staged.delete();
                    finish(web,"无法启动系统安装器，请检查安装权限","");
                }
            });
        } catch (Exception e) { finish(web,"安装包复核或备份失败，已停止更新",""); }
    }

    private void finish(WebView web,String error,String value) {
        String js="window.taskFlowFile?.("+JSONObject.quote(error)+","+JSONObject.quote(value)+")";
        home.runOnUiThread(() -> {
            if (!home.isDestroyed()) web.evaluateJavascript(js,null);
        });
    }
}
