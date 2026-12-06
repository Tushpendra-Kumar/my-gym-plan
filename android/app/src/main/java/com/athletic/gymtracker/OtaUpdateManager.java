package com.athletic.gymtracker;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Multi-mirror uncached APK OTA update checker, stale-CDN-guarded downloader,
 * and FileProvider in-app installer for My GYM Plan.
 */
public class OtaUpdateManager {

    public static final String GITHUB_OWNER = "Tushpendra-Kumar";
    public static final String REPO_NAME = "my-gym-plan";
    public static final String BRANCH = "main";
    public static final String LIVE_SITE_BASE_URL = "https://codebytushu.com";
    public static final String APK_FILENAME = "GymPlan.apk";

    private static final String PREFS_NAME = "tushu_ota_state";
    private static final String KEY_LAST_LAUNCHED_CODE = "last_launched_version_code";
    private static final long MIN_VALID_APK_BYTES = 1_000_000L;
    private static final int BUFFER_SIZE_BYTES = 16 * 1024; // 16 KB

    // Manifest mirror URLs in strict priority order
    private static final String[] MANIFEST_MIRROR_NAMES = new String[]{
            "GitHub Contents API",
            "Live Site Mirror",
            "GitHub Raw",
            "jsDelivr CDN"
    };
    private static final String[] MANIFEST_MIRROR_URLS = new String[]{
            "https://api.github.com/repos/" + GITHUB_OWNER + "/" + REPO_NAME + "/contents/public/apk/version.json?ref=" + BRANCH,
            LIVE_SITE_BASE_URL + "/apk/version.json",
            "https://raw.githubusercontent.com/" + GITHUB_OWNER + "/" + REPO_NAME + "/" + BRANCH + "/public/apk/version.json",
            "https://cdn.jsdelivr.net/gh/" + GITHUB_OWNER + "/" + REPO_NAME + "@" + BRANCH + "/public/apk/version.json"
    };

    // APK mirror fallbacks
    private static final String LIVE_SITE_APK = LIVE_SITE_BASE_URL + "/apk/" + APK_FILENAME;
    private static final String GITHUB_RAW_PUBLIC_APK = "https://raw.githubusercontent.com/" + GITHUB_OWNER + "/" + REPO_NAME + "/" + BRANCH + "/public/apk/" + APK_FILENAME;
    private static final String GITHUB_RAW_APK = "https://raw.githubusercontent.com/" + GITHUB_OWNER + "/" + REPO_NAME + "/" + BRANCH + "/apk/" + APK_FILENAME;
    private static final String GITHUB_ROOT_APK = "https://raw.githubusercontent.com/" + GITHUB_OWNER + "/" + REPO_NAME + "/" + BRANCH + "/" + APK_FILENAME;
    private static final String JSDELIVR_APK = "https://cdn.jsdelivr.net/gh/" + GITHUB_OWNER + "/" + REPO_NAME + "@" + BRANCH + "/public/apk/" + APK_FILENAME;

    public interface CheckCallback {
        void onResult(JSONObject result);
    }

    public interface DownloadCallback {
        void onProgress(int percent, double downloadedMb, double totalMb, String mirrorLabel);
        void onVerifiedReady(File apkFile, long archiveVersionCode);
        void onError(String message);
    }

    public static boolean isNetworkAvailable(Context context) {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            NetworkInfo active = cm.getActiveNetworkInfo();
            return active != null && active.isConnected();
        } catch (Exception e) {
            return false;
        }
    }

    public static long getInstalledVersionCode(Context context) {
        try {
            PackageInfo pInfo = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(pInfo);
        } catch (Exception e) {
            return BuildConfig.VERSION_CODE;
        }
    }

    public static String getInstalledVersionName(Context context) {
        try {
            PackageInfo pInfo = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return pInfo.versionName != null ? pInfo.versionName : BuildConfig.VERSION_NAME;
        } catch (Exception e) {
            return BuildConfig.VERSION_NAME;
        }
    }

    public static JSONObject getStartupState(Context context) {
        JSONObject obj = new JSONObject();
        try {
            long currentCode = getInstalledVersionCode(context);
            String currentName = getInstalledVersionName(context);
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            long lastLaunched = prefs.getLong(KEY_LAST_LAUNCHED_CODE, 0L);

            boolean justUpdated = false;
            if (lastLaunched == 0L) {
                prefs.edit().putLong(KEY_LAST_LAUNCHED_CODE, currentCode).apply();
            } else if (lastLaunched < currentCode) {
                justUpdated = true;
            }

            obj.put("versionCode", currentCode);
            obj.put("versionName", currentName);
            obj.put("lastLaunchedVersionCode", lastLaunched);
            obj.put("justUpdated", justUpdated);
        } catch (Exception ignored) {}
        return obj;
    }

    public static void acknowledgeJustUpdated(Context context) {
        try {
            long currentCode = getInstalledVersionCode(context);
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putLong(KEY_LAST_LAUNCHED_CODE, currentCode).apply();
        } catch (Exception ignored) {}
    }

    public static void checkForUpdates(final Context context, final CheckCallback callback) {
        new Thread(() -> {
            JSONObject out = new JSONObject();
            try {
                final long installedCode = getInstalledVersionCode(context);
                final String installedName = getInstalledVersionName(context);
                out.put("installedVersionCode", installedCode);
                out.put("installedVersionName", installedName);
                out.put("checkedAtIso", getIsoNow());

                if (!isNetworkAvailable(context)) {
                    out.put("status", "offline");
                    out.put("message", "Internet is OFF. Turn on Wi-Fi or Mobile Data to check for updates.");
                    callback.onResult(out);
                    return;
                }

                JSONObject bestManifest = null;
                String bestSource = "";
                long bestCode = -1L;

                for (int i = 0; i < MANIFEST_MIRROR_URLS.length; i++) {
                    String baseUrl = MANIFEST_MIRROR_URLS[i];
                    String sourceName = MANIFEST_MIRROR_NAMES[i];
                    boolean isGitHubApi = baseUrl.contains("api.github.com");

                    JSONObject candidate = fetchManifestFromMirror(baseUrl, isGitHubApi);
                    if (candidate == null) continue;

                    long remoteCode = candidate.optLong("versionCode", -1L);
                    if (remoteCode <= 0) continue;

                    if (remoteCode > bestCode) {
                        bestCode = remoteCode;
                        bestManifest = candidate;
                        bestSource = sourceName;
                    }

                    // Stop early as soon as a newer version is found
                    if (remoteCode > installedCode) {
                        bestCode = remoteCode;
                        bestManifest = candidate;
                        bestSource = sourceName;
                        break;
                    }
                }

                if (bestManifest == null) {
                    out.put("status", "error");
                    out.put("message", "Unable to reach update servers right now. Please try again.");
                    callback.onResult(out);
                    return;
                }

                long remoteCode = bestManifest.optLong("versionCode", installedCode);
                String remoteName = bestManifest.optString("versionName", installedName);
                String apkUrl = bestManifest.optString("apkUrl", GITHUB_RAW_PUBLIC_APK);
                String notes = bestManifest.optString("notes", "");
                String updatedAt = bestManifest.optString("updatedAt", "");

                out.put("remoteVersionCode", remoteCode);
                out.put("remoteVersionName", remoteName);
                out.put("apkUrl", apkUrl);
                out.put("notes", notes);
                out.put("updatedAt", updatedAt);
                out.put("sourceName", bestSource);

                // Parse and filter missed releases strictly: installedCode < entry.versionCode <= remoteCode
                List<JSONObject> missedList = parseMissedReleases(bestManifest, installedCode, remoteCode, remoteName, updatedAt, notes);

                if (remoteCode > installedCode) {
                    out.put("status", "update_available");
                    if (!missedList.isEmpty()) {
                        out.put("latestRelease", missedList.get(0));
                        JSONArray older = new JSONArray();
                        for (int idx = 1; idx < missedList.size(); idx++) {
                            older.put(missedList.get(idx));
                        }
                        out.put("missedReleases", older);
                    }
                } else {
                    out.put("status", "up_to_date");
                    // Include latest release notes for transparency inside UpToDate dialog
                    JSONArray releasesArr = bestManifest.optJSONArray("releases");
                    if (releasesArr != null && releasesArr.length() > 0) {
                        out.put("latestRelease", releasesArr.optJSONObject(0));
                    }
                }
                callback.onResult(out);
            } catch (Exception e) {
                try {
                    out.put("status", "error");
                    out.put("message", "Update check failed: " + (e.getMessage() != null ? e.getMessage() : "Unknown error"));
                    callback.onResult(out);
                } catch (Exception ignored) {}
            }
        }).start();
    }

    private static List<JSONObject> parseMissedReleases(
            JSONObject manifest,
            long installedCode,
            long remoteCode,
            String remoteName,
            String updatedAt,
            String notesFallback
    ) {
        List<JSONObject> filtered = new ArrayList<>();
        JSONArray releases = manifest.optJSONArray("releases");

        if (releases != null && releases.length() > 0) {
            for (int i = 0; i < releases.length(); i++) {
                JSONObject entry = releases.optJSONObject(i);
                if (entry == null) continue;
                long code = entry.optLong("versionCode", -1L);
                if (code > installedCode && code <= remoteCode) {
                    filtered.add(entry);
                }
            }
        }

        // Sort descending by versionCode (latest first, older skipped versions below)
        Collections.sort(filtered, (a, b) -> Long.compare(b.optLong("versionCode", 0L), a.optLong("versionCode", 0L)));

        // Fall back to splitting notes if releases[] is missing or empty
        if (filtered.isEmpty() && remoteCode > installedCode) {
            try {
                JSONObject fallback = new JSONObject();
                fallback.put("versionCode", remoteCode);
                fallback.put("versionName", remoteName);
                fallback.put("updatedAt", updatedAt);
                JSONArray pts = new JSONArray();
                String raw = notesFallback != null ? notesFallback.trim() : "";
                if (!raw.isEmpty()) {
                    String[] parts = raw.split("[\\r\\n•;]+");
                    for (String p : parts) {
                        String clean = p.trim();
                        if (!clean.isEmpty()) pts.put(clean);
                    }
                }
                if (pts.length() == 0) {
                    pts.put("Performance improvements, stability & security updates.");
                }
                fallback.put("points", pts);
                filtered.add(fallback);
            } catch (Exception ignored) {}
        }

        return filtered;
    }

    private static JSONObject fetchManifestFromMirror(String baseUrl, boolean isGitHubApi) {
        HttpURLConnection conn = null;
        try {
            long cb = System.currentTimeMillis();
            String sep = baseUrl.contains("?") ? "&" : "?";
            URL url = new URL(baseUrl + sep + "cb=" + cb);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(9000);
            conn.setReadTimeout(10000);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Cache-Control", "no-cache, no-store, max-age=0");
            conn.setRequestProperty("Pragma", "no-cache");
            if (isGitHubApi) {
                conn.setRequestProperty("Accept", "application/vnd.github.raw+json");
                conn.setRequestProperty("User-Agent", "GymPlan-OTA-Updater");
            }

            int code = conn.getResponseCode();
            if (code != 200) return null;

            String ctype = conn.getContentType();
            if (ctype != null && ctype.toLowerCase(Locale.ROOT).contains("text/html")) {
                return null;
            }

            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
            reader.close();

            String trimmed = sb.toString().replace("\uFEFF", "").trim();
            if (trimmed.isEmpty() || trimmed.startsWith("<")) return null;
            return new JSONObject(trimmed);
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static void downloadApkWithGuard(
            final Context context,
            final long expectedVersionCode,
            final String manifestApkUrl,
            final DownloadCallback callback
    ) {
        new Thread(() -> {
            File otaDir = new File(context.getCacheDir(), "ota");
            deleteRecursive(otaDir);
            if (!otaDir.mkdirs()) {
                callback.onError("Unable to prepare temporary cache directory for update.");
                return;
            }
            File destApk = new File(otaDir, "update.apk");

            LinkedHashSet<String> mirrorSet = new LinkedHashSet<>();
            mirrorSet.add(LIVE_SITE_APK);
            if (manifestApkUrl != null && !manifestApkUrl.trim().isEmpty()) {
                mirrorSet.add(manifestApkUrl.trim());
            }
            mirrorSet.add(GITHUB_RAW_PUBLIC_APK);
            mirrorSet.add(GITHUB_RAW_APK);
            mirrorSet.add(GITHUB_ROOT_APK);
            mirrorSet.add(JSDELIVR_APK);

            List<String> mirrors = new ArrayList<>(mirrorSet);
            String lastFailure = "Unable to download update APK from mirrors.";

            for (int m = 0; m < mirrors.size(); m++) {
                String baseUrl = mirrors.get(m);
                String mirrorLabel = describeMirror(baseUrl);

                if (destApk.exists()) {
                    destApk.delete();
                }

                String downloadErr = streamApkFromMirror(baseUrl, mirrorLabel, destApk, callback);
                if (downloadErr != null) {
                    lastFailure = mirrorLabel + ": " + downloadErr;
                    if (destApk.exists()) destApk.delete();
                    continue;
                }

                // Guard 1: Reject tiny/corrupt downloads (< 1,000,000 bytes)
                if (!destApk.exists() || destApk.length() < MIN_VALID_APK_BYTES) {
                    lastFailure = mirrorLabel + ": Downloaded file incomplete or corrupt.";
                    if (destApk.exists()) destApk.delete();
                    continue;
                }

                // Guard 2: Critical Stale-CDN Guard via PackageManager.getPackageArchiveInfo
                PackageInfo archiveInfo = context.getPackageManager().getPackageArchiveInfo(destApk.getAbsolutePath(), 0);
                if (archiveInfo == null) {
                    lastFailure = mirrorLabel + ": Invalid APK archive package.";
                    destApk.delete();
                    continue;
                }

                if (!context.getPackageName().equals(archiveInfo.packageName)) {
                    lastFailure = mirrorLabel + ": Package mismatch (" + archiveInfo.packageName + ").";
                    destApk.delete();
                    continue;
                }

                long archiveCode = PackageInfoCompat.getLongVersionCode(archiveInfo);
                if (archiveCode < expectedVersionCode) {
                    // Reject stale CDN mirror and fall through to next mirror automatically
                    lastFailure = mirrorLabel + " served stale APK build (" + archiveCode + " < " + expectedVersionCode + "). Trying next mirror...";
                    destApk.delete();
                    continue;
                }

                callback.onVerifiedReady(destApk, archiveCode);
                return;
            }

            callback.onError(lastFailure);
        }).start();
    }

    private static String streamApkFromMirror(
            String baseUrl,
            String mirrorLabel,
            File destFile,
            DownloadCallback callback
    ) {
        HttpURLConnection conn = null;
        try {
            long cb = System.currentTimeMillis();
            String sep = baseUrl.contains("?") ? "&" : "?";
            URL url = new URL(baseUrl + sep + "cb=" + cb);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(25000);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Cache-Control", "no-cache, no-store, max-age=0");
            conn.setRequestProperty("Pragma", "no-cache");

            int code = conn.getResponseCode();
            if (code != 200) {
                return "HTTP " + code;
            }

            String ctype = conn.getContentType();
            if (ctype != null && ctype.toLowerCase(Locale.ROOT).contains("text/html")) {
                return "Mirror returned HTML instead of APK";
            }

            long totalBytes = conn.getContentLengthLong();
            if (totalBytes <= 0) {
                totalBytes = conn.getContentLength();
            }

            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(destFile)) {
                byte[] buffer = new byte[BUFFER_SIZE_BYTES];
                long downloadedBytes = 0L;
                int bytesRead;
                long lastEmitMs = 0L;

                while ((bytesRead = in.read(buffer)) != -1) {
                    out.write(buffer, 0, bytesRead);
                    downloadedBytes += bytesRead;

                    long now = System.currentTimeMillis();
                    if (now - lastEmitMs >= 120) {
                        lastEmitMs = now;
                        double dlMb = downloadedBytes / 1048576.0;
                        double totMb = totalBytes > 0 ? (totalBytes / 1048576.0) : 0.0;
                        int pct = totalBytes > 0
                                ? (int) Math.min(99L, (downloadedBytes * 100L) / totalBytes)
                                : 50;
                        callback.onProgress(pct, dlMb, totMb, mirrorLabel);
                    }
                }
                out.flush();

                double finalMb = downloadedBytes / 1048576.0;
                double totMb = totalBytes > 0 ? (totalBytes / 1048576.0) : finalMb;
                callback.onProgress(100, finalMb, totMb, mirrorLabel);
            }
            return null;
        } catch (Exception e) {
            return e.getMessage() != null ? e.getMessage() : "Connection interrupted";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static boolean canInstallPackages(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                return context.getPackageManager().canRequestPackageInstalls();
            } catch (Exception e) {
                return false;
            }
        }
        return true;
    }

    public static Intent buildInstallPermissionIntent(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName())
            );
        }
        return new Intent(Settings.ACTION_SECURITY_SETTINGS);
    }

    public static boolean launchApkInstaller(Context context, File apkFile) {
        if (apkFile == null || !apkFile.exists()) return false;
        try {
            Uri apkUri = FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(installIntent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String describeMirror(String url) {
        if (url.contains("codebytushu.com")) return "Live Site";
        if (url.contains("jsdelivr.net")) return "jsDelivr CDN";
        if (url.contains("raw.githubusercontent.com")) return "GitHub Raw";
        return "Mirror";
    }

    private static String getIsoNow() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }
}
