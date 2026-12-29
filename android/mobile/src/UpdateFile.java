package local.taskflow.mobile;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.Arrays;
import static local.taskflow.mobile.Store.check;

/** Share only the verified, private copy with the system installer. */
public final class UpdateFile extends ContentProvider {
    static final String MIME = "application/vnd.android.package-archive";
    private static final String AUTHORITY = "local.taskflow.mobile.update";

    static UpgradeReview prepare(Activity home, Uri source) throws Exception {
        File staged = new File(home.getCacheDir(),"upgrade-" + java.util.UUID.randomUUID() + ".apk");
        if (!staged.createNewFile()) throw new IOException();
        try {
            try (InputStream in = home.getContentResolver().openInputStream(source);
                 FileOutputStream out = new FileOutputStream(staged)) {
                byte[] buf = new byte[32768];
                int count=0,n;
                while ((n=in.read(buf))!=-1) {
                    count += n;
                    check(count <= 64*1024*1024, "安装包超过 64 MiB");
                    out.write(buf,0,n);
                }
            }
            PackageManager pm = home.getPackageManager();
            PackageInfo before = pm.getPackageInfo(home.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo after = pm.getPackageArchiveInfo(staged.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
            check(after != null && before.packageName.equals(after.packageName), "请选择 TaskFlow 安卓独立版安装包");
            check(after.signingInfo != null && before.signingInfo != null &&
                Arrays.equals(before.signingInfo.getApkContentsSigners(),after.signingInfo.getApkContentsSigners()),
                "安装包签名不同，已停止更新");
            return new UpgradeReview(staged, before.versionName, before.getLongVersionCode(),
                after.versionName, after.getLongVersionCode());
        } catch (Exception e) {
            staged.delete();
            throw e;
        }
    }

    static Uri confirmed(Activity home, UpgradeReview review) throws Exception {
        review.confirm(() -> Database.open(home).transaction(store -> Backup.save(store,"upgrade")));
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(review.staged.getName()).build();
    }

    private File verifiedFile(Uri uri) {
        String name = uri.getLastPathSegment();
        if (!AUTHORITY.equals(uri.getAuthority()) || uri.getPathSegments().size()!=1 ||
            name == null || !name.matches("upgrade-[a-f0-9-]{36}[.]apk")) throw new SecurityException();
        return new File(getContext().getCacheDir(),name);
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return MIME; }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new SecurityException();
        return ParcelFileDescriptor.open(verifiedFile(uri),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri,String[] projection,String sel,String[] args,String order) {
        File file=verifiedFile(uri);
        if (projection == null) projection=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(projection);
        MatrixCursor.RowBuilder row=cursor.newRow();
        for (String field:projection) {
            if (OpenableColumns.DISPLAY_NAME.equals(field)) row.add("TaskFlow.apk");
            else if (OpenableColumns.SIZE.equals(field)) row.add(file.length());
            else row.add(null);
        }
        return cursor;
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri,String sel,String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri,ContentValues values,String sel,String[] args) { throw new UnsupportedOperationException(); }
}
