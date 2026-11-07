package com.ourdynamic.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/** Hands the camera app a private file to save the photo into (kept in the app's cache, cleared as it goes). */
public class CaptureProvider extends ContentProvider {
    static final String AUTH = "com.ourdynamic.app.capture";

    private static File dir(Context c) { File d = new File(c.getCacheDir(), "camera"); d.mkdirs(); return d; }

    static Uri newPhoto(Context c) {
        File[] old = dir(c).listFiles();
        if (old != null) for (File f : old) if (f.lastModified() < System.currentTimeMillis() - 3600000) f.delete();
        return Uri.parse("content://" + AUTH + "/photo-" + System.currentTimeMillis() + ".jpg");
    }

    static boolean hasPhoto(Context c, Uri u) {
        File f = file(c, u);
        return f != null && f.length() > 0;
    }

    private static File file(Context c, Uri u) {
        String name = u.getLastPathSegment();
        if (name == null || !name.matches("photo-\\d+\\.jpg")) return null;
        return new File(dir(c), name);
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = file(getContext(), uri);
        if (f == null) throw new FileNotFoundException();
        int m = mode.contains("w") ? ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | (mode.contains("t") ? ParcelFileDescriptor.MODE_TRUNCATE : 0)
                                   : ParcelFileDescriptor.MODE_READ_ONLY;
        return ParcelFileDescriptor.open(f, m);
    }

    @Override public String getType(Uri uri) { return "image/jpeg"; }

    @Override
    public Cursor query(Uri uri, String[] projection, String sel, String[] args, String sort) {
        File f = file(getContext(), uri);
        MatrixCursor c = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
        if (f != null) c.addRow(new Object[] { f.getName(), f.length() });
        return c;
    }

    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
