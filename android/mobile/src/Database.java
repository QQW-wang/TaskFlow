package local.taskflow.mobile;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.*;
import java.util.*;
import org.json.JSONException;

final class Database extends SQLiteOpenHelper {
    private static Database instance;
    static synchronized Database open(Context context) {
        if (instance == null) instance = new Database(context.getApplicationContext());
        return instance;
    }

    private Database(Context context) { super(context, "taskflow.db", null, 2); }
    @Override public void onCreate(SQLiteDatabase db) { Store.create(new AndroidSql(db)); }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion == 1 && newVersion == 2) {
            Store.createSeen(new AndroidSql(db));
            return;
        }
        throw new IllegalStateException("Unsupported database version");
    }

    interface Operation<T> { T apply(Store store) throws JSONException; }

    <T> T transaction(Operation<T> operation) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            T result = operation.apply(new Store(new AndroidSql(db)));
            db.setTransactionSuccessful();
            return result;
        } finally {
            db.endTransaction();
        }
    }

    private static final class AndroidSql implements Store.Sql {
        final SQLiteDatabase db;
        AndroidSql(SQLiteDatabase db) { this.db = db; }
        @Override public void exec(String sql, String... args) {
            if (args.length == 0) db.execSQL(sql);
            else db.execSQL(sql, args);
        }
        @Override public List<String[]> query(String sql, String... args) {
            List<String[]> rows = new ArrayList<>();
            try (Cursor c = db.rawQuery(sql, args)) {
                while (c.moveToNext()) {
                    String[] row = new String[c.getColumnCount()];
                    for (int i = 0; i < row.length; i++) row[i] = c.getString(i);
                    rows.add(row);
                }
            }
            return rows;
        }
    }
}
