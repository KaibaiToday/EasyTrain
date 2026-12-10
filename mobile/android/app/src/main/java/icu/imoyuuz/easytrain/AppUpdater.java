package icu.imoyuuz.easytrain;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * 启动时自检更新。
 *
 * 流程：GET /download/app-latest.json -> versionCode 比本地大才继续 ->
 * 下载 APK 到 cache/update -> 校验 md5 -> 拉起系统安装器。
 * 清单与安装包由 mobile/scripts/release-apk.ps1 在打包时生成并上传，
 * 壳里只认清单里的 versionCode / md5 / url 三个字段。
 *
 * 任何一步失败都静默退出（只写日志），更新不能挡住用户用 App。
 */
final class AppUpdater {

    private static final String TAG = "AppUpdater";

    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());

    private AppUpdater(Activity activity) {
        this.activity = activity;
    }

    /** 在 onCreate 里调用；内部起后台线程，不阻塞启动。 */
    static void checkOnLaunch(Activity activity) {
        new AppUpdater(activity).check();
    }

    private void check() {
        new Thread(() -> {
            try {
                JSONObject meta = new JSONObject(httpGet(activity.getString(R.string.update_manifest_url)));
                int remoteCode = meta.optInt("versionCode", 0);
                int localCode = localVersionCode();
                if (remoteCode <= localCode) {
                    // 已是最新：顺手清掉上次下载残留
                    deleteQuietly(new File(activity.getCacheDir(), "update"));
                    return;
                }
                String md5 = meta.optString("md5", "").trim().toLowerCase(Locale.ROOT);
                String url = meta.optString("url", "").trim();
                if (md5.isEmpty() || url.isEmpty()) {
                    Log.w(TAG, "manifest missing md5/url, skip");
                    return;
                }
                String name = meta.optString("versionName", String.valueOf(remoteCode));
                String size = humanSize(meta.optLong("size", 0));
                String notes = meta.optString("notes", "").trim();

                StringBuilder message = new StringBuilder()
                        .append("当前版本 ").append(localVersionName())
                        .append("，最新版本 ").append(name)
                        .append("（").append(size).append("）");
                if (!notes.isEmpty()) message.append("\n\n").append(notes);

                main.post(() -> {
                    if (activity.isFinishing() || activity.isDestroyed()) return;
                    new AlertDialog.Builder(activity)
                            .setTitle("发现新版本")
                            .setMessage(message)
                            .setNegativeButton("稍后", null)
                            .setPositiveButton("立即更新", (dialog, which) -> download(url, md5))
                            .show();
                });
            } catch (Exception e) {
                Log.w(TAG, "update check skipped: " + e);
            }
        }, "app-update-check").start();
    }

    private void download(String apkUrl, String expectedMd5) {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(24 * activity.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);

        TextView label = new TextView(activity);
        label.setText("正在下载新版本…");
        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);

        box.addView(label);
        box.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("更新")
                .setView(box)
                .setCancelable(false)
                .show();

        new Thread(() -> {
            File dir = new File(activity.getCacheDir(), "update");
            File part = new File(dir, "app-latest.part");
            File apk = new File(dir, "app-latest.apk");
            HttpURLConnection conn = null;
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
                conn = open(apkUrl);
                long total = conn.getContentLength();
                long done = 0;
                int lastPercent = -1;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        out.write(buffer, 0, read);
                        done += read;
                        if (total > 0) {
                            int percent = (int) (done * 100 / total);
                            if (percent != lastPercent) {
                                lastPercent = percent;
                                main.post(() -> bar.setProgress(percent));
                            }
                        }
                    }
                }

                String actual = md5Of(part);
                if (!actual.equalsIgnoreCase(expectedMd5)) {
                    throw new IOException("md5 mismatch: expected " + expectedMd5 + " but was " + actual);
                }
                if (apk.exists() && !apk.delete()) throw new IOException("cannot replace previous apk");
                if (!part.renameTo(apk)) throw new IOException("cannot move downloaded apk");

                main.post(() -> {
                    dialog.dismiss();
                    install(apk);
                });
            } catch (Exception e) {
                Log.w(TAG, "download failed: " + e);
                deleteQuietly(part);
                main.post(() -> {
                    dialog.dismiss();
                    toast("更新包下载失败，请稍后再试");
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "app-update-download").start();
    }

    private void install(File apk) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !activity.getPackageManager().canRequestPackageInstalls()) {
            toast("请允许本应用安装应用，返回后点「立即更新」重试");
            try {
                activity.startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (Exception e) {
                Log.w(TAG, "cannot open install permission settings", e);
            }
            return;
        }

        Uri uri = FileProvider.getUriForFile(
                activity, activity.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(intent);
        } catch (Exception e) {
            Log.w(TAG, "cannot launch installer", e);
            toast("无法启动安装器，请到下载页手动安装");
        }
    }

    // ---------- 小工具 ----------

    private HttpURLConnection open(String url) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(20000);
        conn.setInstanceFollowRedirects(true);
        conn.setUseCaches(false);
        conn.setRequestProperty("Cache-Control", "no-cache, no-store, max-age=0");
        conn.setRequestProperty("Pragma", "no-cache");
        conn.setRequestProperty("Accept", "application/json, application/octet-stream");
        conn.setRequestProperty("User-Agent", "EasyTrain-Android/" + localVersionName());
        int code = conn.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            throw new IOException("HTTP " + code + " for " + url);
        }
        return conn;
    }

    private String httpGet(String url) throws IOException {
        HttpURLConnection conn = open(url);
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
            return body.toString();
        } finally {
            conn.disconnect();
        }
    }

    private static String md5Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("MD5");
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) digest.update(buffer, 0, read);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
        return hex.toString();
    }

    private int localVersionCode() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? (int) info.getLongVersionCode()
                    : info.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    private String localVersionName() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return info.versionName == null ? "?" : info.versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    private static String humanSize(long bytes) {
        if (bytes <= 0) return "未知大小";
        if (bytes < 1024 * 1024) return String.format(Locale.ROOT, "%.0f KB", bytes / 1024.0);
        return String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0));
    }

    private void toast(String message) {
        Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
    }

    private static void deleteQuietly(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) for (File child : children) deleteQuietly(child);
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }
}
