package com.athletic.gymtracker;

import android.Manifest;
import android.accounts.AccountManager;
import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    private WebView webView;
    private static final int REQ_CODE_NOTIF = 1001;
    private String pendingUpiTxnRef = "";
    private ActivityResultLauncher<Intent> upiPaymentLauncher;
    private ActivityResultLauncher<Intent> googleAccountPickerLauncher;
    private volatile ServerSocket authServerSocket;
    private Thread authServerThread;
    private volatile boolean googleAuthInProgress = false;
    private volatile boolean googleAuthDelivered = false;
    private volatile String pendingGoogleAuthJson = null;

    // Live OTA & GitHub Releases Configuration (Tushpendra-Kumar/my-gym-plan)
    private static final String OTA_RAW_BASE = "https://raw.githubusercontent.com/Tushpendra-Kumar/my-gym-plan/main/";
    private static final String OTA_MANIFEST_URL = OTA_RAW_BASE + "ota-manifest.json";
    private static final String OTA_RELEASES_URL = "https://github.com/Tushpendra-Kumar/my-gym-plan/releases/latest";
    private static final int BUNDLED_OTA_BUILD_NUMBER = 23;
    private static final String BUNDLED_OTA_VERSION = "0.07.0";
    private static final String OTA_PREFS = "tushu_ota_state";

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Enforce pure Black & White Recents/Task Switcher bar (zero purple tint)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                setTaskDescription(new ActivityManager.TaskDescription(
                        getString(R.string.app_name),
                        R.mipmap.ic_launcher,
                        0xFF111111
                ));
            }
        } catch (Exception ignored) {}

        // Create Channel for Android 8+
        ReminderReceiver.createNotificationChannel(this);

        // Request Android 13+ Notification Permission if needed
        checkNotificationPermission();

        // Register UPI ActivityResultLauncher for Native UPI App Checkout
        upiPaymentLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    String rawResponse = "";
                    if (result.getData() != null) {
                        if (result.getData().getStringExtra("response") != null) {
                            rawResponse = result.getData().getStringExtra("response");
                        } else if (result.getData().getData() != null && result.getData().getData().getQuery() != null) {
                            rawResponse = result.getData().getData().getQuery();
                        }
                    }
                    deliverUpiResultToWeb(result.getResultCode(), rawResponse);
                }
        );

        // Register Native Google Account Picker fallback launcher
        googleAccountPickerLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null) {
                        String accountName = result.getData().getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
                        if (accountName != null && !accountName.trim().isEmpty()) {
                            try {
                                String cleanEmail = accountName.trim();
                                String namePart = cleanEmail.contains("@")
                                        ? cleanEmail.substring(0, cleanEmail.indexOf('@'))
                                        : cleanEmail;
                                JSONObject payload = new JSONObject();
                                payload.put("email", cleanEmail);
                                payload.put("displayName", namePart);
                                payload.put("uid", "goog_" + Integer.toHexString(cleanEmail.toLowerCase(Locale.ROOT).hashCode()));
                                payload.put("isLocalPickerOnly", true);
                                deliverGoogleAuthSuccess(payload.toString());
                                return;
                            } catch (Exception ignored) {}
                        }
                    }
                    deliverGoogleAuthCancelled();
                }
        );

        // Create WebView
        webView = new WebView(this);
        setContentView(webView);

        // Configure WebView for 100% Offline Local Operation
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.clearCache(true);

        // Prevent external browser from opening and transparently serve Live OTA web updates
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    if (request != null && request.getUrl() != null) {
                        String fullUrl = request.getUrl().toString();
                        String assetPrefix = "file:///android_asset/www/";
                        File otaDir = new File(getFilesDir(), "ota_www");
                        String otaPrefix = Uri.fromFile(otaDir).toString();
                        if (!otaPrefix.endsWith("/")) otaPrefix += "/";

                        String relPath = null;
                        if (fullUrl.startsWith(assetPrefix)) {
                            relPath = fullUrl.substring(assetPrefix.length());
                        } else if (fullUrl.startsWith(otaPrefix)) {
                            relPath = fullUrl.substring(otaPrefix.length());
                        }

                        if (relPath != null && !relPath.isEmpty() && !relPath.contains("..")) {
                            int qIdx = relPath.indexOf('?');
                            if (qIdx >= 0) relPath = relPath.substring(0, qIdx);
                            int hIdx = relPath.indexOf('#');
                            if (hIdx >= 0) relPath = relPath.substring(0, hIdx);

                            // 1. Try OTA updated file first
                            if (isOtaBundleActive()) {
                                File otaFile = new File(otaDir, relPath);
                                if (otaFile.exists() && otaFile.isFile() && otaFile.length() > 0) {
                                    return new WebResourceResponse(
                                            guessMimeType(relPath),
                                            "UTF-8",
                                            new FileInputStream(otaFile)
                                    );
                                }
                            }

                            // 2. Fallback to bundled asset so hero image, icons, etc. NEVER break
                            try {
                                InputStream is = getAssets().open("www/" + relPath);
                                return new WebResourceResponse(
                                        guessMimeType(relPath),
                                        "UTF-8",
                                        is
                                );
                            } catch (Exception ignored) {}
                        }
                    }
                } catch (Exception ignored) {}
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url != null && (url.startsWith("file:///android_asset/") || url.startsWith("file:///"))) {
                    return false;
                }
                if (url != null && url.startsWith("mailto:")) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {}
                    return true;
                }
                return true; // Strict offline boundary: block external web leaks
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                handleIncomingIntent(getIntent());
            }
        });
        webView.setWebChromeClient(new WebChromeClient());

        // Register Native JavaScript Bridge for Offline Reminders & Alarms
        webView.addJavascriptInterface(new WebAppInterface(this), "Android");

        // Load 100% Offline Local Assets (Prefer Live OTA bundle if active, fallback to bundled APK assets)
        File otaIndex = new File(new File(getFilesDir(), "ota_www"), "index.html");
        if (isOtaBundleActive() && otaIndex.exists()) {
            webView.loadUrl(Uri.fromFile(otaIndex).toString());
        } else {
            webView.loadUrl("file:///android_asset/www/index.html");
        }

        // Handle Back button - Multi-Tier Navigation (Modals -> Drawer -> Tabs -> Home -> Double-Back Exit)
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private long lastBackPressTime = 0;

            @Override
            public void handleOnBackPressed() {
                if (webView == null) {
                    finish();
                    return;
                }

                // Call JavaScript handleBackPress to close open modals/drawers or navigate back to Home tab
                webView.evaluateJavascript(
                        "(function() { return (typeof window.handleBackPress === 'function') ? window.handleBackPress() : 'unhandled'; })();",
                        value -> {
                            String result = (value != null) ? value.replace("\"", "").trim() : "unhandled";

                            if ("handled".equalsIgnoreCase(result)) {
                                // Web view handled closing modal, drawer, or switching to Home tab
                                return;
                            }

                            // If we are already on Home tab with no modals open, require double-back to exit
                            long currentTime = System.currentTimeMillis();
                            if (currentTime - lastBackPressTime < 2000) {
                                finish();
                            } else {
                                lastBackPressTime = currentTime;
                                Toast.makeText(MainActivity.this, "Press back again to exit Gym Plan", Toast.LENGTH_SHORT).show();
                            }
                        }
                );
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null || webView == null) return;
        String reminderType = intent.getStringExtra("target_reminder");
        if (reminderType != null && !reminderType.isEmpty()) {
            // Trigger JavaScript deep link
            String js = "if (window.handleNotificationDeepLink) { window.handleNotificationDeepLink('" + reminderType + "'); }";
            webView.post(() -> webView.evaluateJavascript(js, null));
        }

        Uri data = intent.getData();
        if (data != null && "gymplan".equalsIgnoreCase(data.getScheme()) && "auth".equalsIgnoreCase(data.getHost())) {
            String status = data.getQueryParameter("status");
            googleAuthInProgress = false;
            if ("fallback_picker".equals(status)) {
                stopAuthServer();
                launchDeviceGoogleAccountPicker();
            } else if ("ok".equals(status)) {
                if (pendingGoogleAuthJson != null && !googleAuthDelivered) {
                    deliverGoogleAuthSuccess(pendingGoogleAuthJson);
                }
                stopAuthServer();
            } else {
                stopAuthServer();
                deliverGoogleAuthCancelled();
            }
        }
    }

    private void checkNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQ_CODE_NOTIF
                );
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
        if (googleAuthInProgress && !googleAuthDelivered) {
            webView.postDelayed(() -> {
                if (googleAuthInProgress && !googleAuthDelivered) {
                    if (pendingGoogleAuthJson != null) {
                        googleAuthInProgress = false;
                        deliverGoogleAuthSuccess(pendingGoogleAuthJson);
                    } else {
                        googleAuthInProgress = false;
                        deliverGoogleAuthCancelled();
                    }
                    stopAuthServer();
                }
            }, 900);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.onPause();
        }
    }

    @Override
    protected void onDestroy() {
        stopAuthServer();
        super.onDestroy();
    }

    // ----------------------------------------------------
    // JAVASCRIPT INTERFACE (Zero-Internet Android Bridge)
    // ----------------------------------------------------
    public class WebAppInterface {
        private final Context mContext;

        public WebAppInterface(Context context) {
            this.mContext = context;
        }

        @JavascriptInterface
        public boolean isNativeAndroid() {
            return true;
        }

        @JavascriptInterface
        public boolean isInternetConnected() {
            return isNetworkAvailable();
        }

        @JavascriptInterface
        public void startGoogleSignIn() {
            if (!isNetworkAvailable()) {
                deliverGoogleAuthError("Internet is OFF. Please turn on Mobile Data or Wi-Fi to sign in with Google.");
                return;
            }
            launchLoopbackGoogleAuth();
        }

        @JavascriptInterface
        public void openDeviceGoogleAccountPicker() {
            runOnUiThread(() -> launchDeviceGoogleAccountPicker());
        }

        @JavascriptInterface
        public void scheduleReminder(String type, int hour, int minute, String title, String message) {
            AlarmManager alarmManager = (AlarmManager) mContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;

            int reqCode = getReqCodeForType(type);

            Intent intent = new Intent(mContext, ReminderReceiver.class);
            intent.putExtra("reminder_type", type);
            intent.putExtra("reminder_title", title);
            intent.putExtra("reminder_message", message);
            intent.putExtra("notif_id", reqCode);

            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                    mContext,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            Calendar calendar = Calendar.getInstance();
            calendar.setTimeInMillis(System.currentTimeMillis());
            calendar.set(Calendar.HOUR_OF_DAY, hour);
            calendar.set(Calendar.MINUTE, minute);
            calendar.set(Calendar.SECOND, 0);

            // If time already passed today, schedule for tomorrow
            if (calendar.getTimeInMillis() <= System.currentTimeMillis()) {
                calendar.add(Calendar.DAY_OF_YEAR, 1);
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setExactAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP,
                        calendar.getTimeInMillis(),
                        pendingIntent
                );
            } else {
                alarmManager.setExact(
                        AlarmManager.RTC_WAKEUP,
                        calendar.getTimeInMillis(),
                        pendingIntent
                );
            }
        }

        @JavascriptInterface
        public void cancelReminder(String type) {
            AlarmManager alarmManager = (AlarmManager) mContext.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;

            int reqCode = getReqCodeForType(type);
            Intent intent = new Intent(mContext, ReminderReceiver.class);
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                    mContext,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.cancel(pendingIntent);
        }

        @JavascriptInterface
        public void markReminderDone(String type) {
            String todayStr = new SimpleDateFormat("yyyy-MM-dd", Locale.getDefault()).format(new Date());
            SharedPreferences prefs = mContext.getSharedPreferences("tushu_reminders", Context.MODE_PRIVATE);
            prefs.edit().putString("last_done_" + type, todayStr).apply();
        }

        @JavascriptInterface
        public boolean isReminderDoneToday(String type) {
            String todayStr = new SimpleDateFormat("yyyy-MM-dd", Locale.getDefault()).format(new Date());
            SharedPreferences prefs = mContext.getSharedPreferences("tushu_reminders", Context.MODE_PRIVATE);
            String lastDone = prefs.getString("last_done_" + type, "");
            return todayStr.equals(lastDone);
        }

        @JavascriptInterface
        public void vibratePhone(long milliseconds) {
            try {
                Vibrator v = (Vibrator) mContext.getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null && v.hasVibrator()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        v.vibrate(VibrationEffect.createOneShot(milliseconds, VibrationEffect.DEFAULT_AMPLITUDE));
                    } else {
                        v.vibrate(milliseconds);
                    }
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void launchUpiPayment(String upiId, String payeeName, String amount, String txnRef, String note) {
            runOnUiThread(() -> {
                try {
                    pendingUpiTxnRef = txnRef != null ? txnRef : "";
                    String safeUpiId = (upiId != null && !upiId.trim().isEmpty()) ? upiId.trim() : "Q788722929@ybl";
                    String safePayee = (payeeName != null && !payeeName.trim().isEmpty()) ? payeeName.trim() : "CodeByTushu";
                    String safeNote = (note != null && !note.trim().isEmpty()) ? note.trim() : "Gym Plan Pro Lifetime";
                    String safeAmount = (amount != null && !amount.trim().isEmpty()) ? amount.trim() : "499.00";

                    String upiUriStr = "upi://pay"
                            + "?pa=" + Uri.encode(safeUpiId, "@")
                            + "&pn=" + Uri.encode(safePayee)
                            + "&tr=" + Uri.encode(pendingUpiTxnRef)
                            + "&tn=" + Uri.encode(safeNote)
                            + "&am=" + Uri.encode(safeAmount)
                            + "&cu=INR";
                    Uri uri = Uri.parse(upiUriStr);

                    Intent upiIntent = new Intent(Intent.ACTION_VIEW, uri);
                    if (!getPackageManager().queryIntentActivities(upiIntent, 0).isEmpty()
                            || upiIntent.resolveActivity(getPackageManager()) != null) {
                        Intent chooser = Intent.createChooser(upiIntent, "Pay ₹499 to CodeByTushu via UPI");
                        upiPaymentLauncher.launch(chooser);
                    } else {
                        JSONObject errPayload = new JSONObject();
                        errPayload.put("status", "NO_UPI_APP");
                        errPayload.put("txnRef", pendingUpiTxnRef);
                        errPayload.put("message", "No UPI app detected on this device. Please scan the QR code or pay using UPI ID " + safeUpiId + ".");
                        deliverUpiJson(errPayload.toString());
                    }
                } catch (Exception e) {
                    try {
                        JSONObject errPayload = new JSONObject();
                        errPayload.put("status", "ERROR");
                        errPayload.put("txnRef", pendingUpiTxnRef);
                        errPayload.put("message", "Unable to open UPI app directly. Please scan the QR code to complete payment.");
                        deliverUpiJson(errPayload.toString());
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public String getAppBuildInfo() {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
                boolean otaActive = isOtaBundleActive();
                int activeBuild = otaActive ? prefs.getInt("ota_build", BUNDLED_OTA_BUILD_NUMBER) : BUNDLED_OTA_BUILD_NUMBER;
                String activeVer = otaActive ? prefs.getString("ota_version", BUNDLED_OTA_VERSION) : BUNDLED_OTA_VERSION;

                JSONObject obj = new JSONObject();
                obj.put("versionName", getInstalledVersionName());
                obj.put("versionCode", getInstalledVersionCode());
                obj.put("otaVersion", activeVer);
                obj.put("otaBuildNumber", activeBuild);
                obj.put("hasOtaActive", otaActive);
                return obj.toString();
            } catch (Exception e) {
                return "{\"versionName\":\"" + BUNDLED_OTA_VERSION + "\",\"versionCode\":7,\"otaVersion\":\"" + BUNDLED_OTA_VERSION + "\",\"otaBuildNumber\":" + BUNDLED_OTA_BUILD_NUMBER + ",\"hasOtaActive\":false}";
            }
        }

        @JavascriptInterface
        public void checkForOtaUpdate() {
            new Thread(() -> {
                try {
                    if (!isNetworkAvailable()) {
                        JSONObject offline = new JSONObject();
                        offline.put("status", "offline");
                        offline.put("message", "Internet is OFF. Turn on mobile data or Wi-Fi to check for updates.");
                        notifyOtaCheckResult(offline.toString());
                        return;
                    }

                    String manifestRaw = httpGetString(OTA_MANIFEST_URL + "?t=" + System.currentTimeMillis());
                    if (manifestRaw == null || manifestRaw.trim().isEmpty()) {
                        JSONObject err = new JSONObject();
                        err.put("status", "error");
                        err.put("message", "Could not fetch update manifest from GitHub. Verify repo is public & pushed.");
                        notifyOtaCheckResult(err.toString());
                        return;
                    }

                    JSONObject remote = new JSONObject(manifestRaw);
                    String remoteVersion = remote.optString("version", BUNDLED_OTA_VERSION);
                    int remoteBuild = remote.optInt("buildNumber", BUNDLED_OTA_BUILD_NUMBER);
                    int remoteNativeCode = remote.optInt("nativeVersionCode", 7);
                    String releasedAt = remote.optString("releasedAt", "");
                    String notes = remote.optString("notes", "New update available.");
                    String releaseUrl = remote.optString("releaseUrl", OTA_RELEASES_URL);

                    SharedPreferences prefs = mContext.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
                    int localBuild = isOtaBundleActive()
                            ? prefs.getInt("ota_build", BUNDLED_OTA_BUILD_NUMBER)
                            : BUNDLED_OTA_BUILD_NUMBER;
                    int localNativeCode = getInstalledVersionCode();

                    JSONObject res = new JSONObject();
                    res.put("remoteVersion", remoteVersion);
                    res.put("remoteBuildNumber", remoteBuild);
                    res.put("releasedAt", releasedAt);
                    res.put("notes", notes);
                    res.put("releaseUrl", releaseUrl);

                    if (remoteNativeCode > localNativeCode) {
                        res.put("status", "apk_required");
                    } else if (remoteBuild > localBuild) {
                        res.put("status", "ota_available");
                    } else {
                        res.put("status", "up_to_date");
                    }
                    notifyOtaCheckResult(res.toString());
                } catch (Exception e) {
                    try {
                        JSONObject err = new JSONObject();
                        err.put("status", "error");
                        err.put("message", "Update check failed. Please check internet connection and try again.");
                        notifyOtaCheckResult(err.toString());
                    } catch (Exception ignored) {}
                }
            }).start();
        }

        @JavascriptInterface
        public void downloadAndApplyOtaUpdate() {
            new Thread(() -> {
                File stagingDir = new File(getFilesDir(), "ota_staging");
                File targetDir = new File(getFilesDir(), "ota_www");
                File backupDir = new File(getFilesDir(), "ota_backup");
                try {
                    if (!isNetworkAvailable()) {
                        notifyOtaError("Internet is OFF. Please turn on internet to download update.");
                        return;
                    }

                    String manifestRaw = httpGetString(OTA_MANIFEST_URL + "?t=" + System.currentTimeMillis());
                    if (manifestRaw == null || manifestRaw.trim().isEmpty()) {
                        notifyOtaError("Could not reach GitHub update server.");
                        return;
                    }

                    JSONObject remote = new JSONObject(manifestRaw);
                    String remoteVersion = remote.optString("version", BUNDLED_OTA_VERSION);
                    int remoteBuild = remote.optInt("buildNumber", BUNDLED_OTA_BUILD_NUMBER);
                    int remoteNativeCode = remote.optInt("nativeVersionCode", getInstalledVersionCode());
                    JSONArray files = remote.optJSONArray("files");

                    if (files == null || files.length() == 0) {
                        notifyOtaError("Update manifest has no files listed.");
                        return;
                    }

                    // Clean staging folder before downloading
                    deleteRecursive(stagingDir);
                    if (!stagingDir.mkdirs()) {
                        notifyOtaError("Unable to prepare internal storage for update.");
                        return;
                    }

                    int total = files.length();
                    for (int i = 0; i < total; i++) {
                        String relPath = files.optString(i, "").trim();
                        if (relPath.isEmpty() || relPath.contains("..")) continue;

                        notifyOtaProgress(i + 1, total, relPath);
                        File destFile = new File(stagingDir, relPath);
                        File parent = destFile.getParentFile();
                        if (parent != null && !parent.exists()) parent.mkdirs();

                        String fileUrl = OTA_RAW_BASE + relPath + "?t=" + System.currentTimeMillis();
                        boolean ok = downloadUrlToFile(fileUrl, destFile);
                        if (!ok || !destFile.exists() || destFile.length() == 0) {
                            deleteRecursive(stagingDir);
                            notifyOtaError("Download interrupted on " + relPath + ". Existing app is completely safe.");
                            return;
                        }
                    }

                    // Verify index.html exists in staging
                    File stagedIndex = new File(stagingDir, "index.html");
                    if (!stagedIndex.exists() || stagedIndex.length() < 500) {
                        deleteRecursive(stagingDir);
                        notifyOtaError("Update verification failed. Keeping current working build.");
                        return;
                    }

                    // Atomic swap: target -> backup, staging -> target
                    deleteRecursive(backupDir);
                    if (targetDir.exists()) {
                        targetDir.renameTo(backupDir);
                    }
                    boolean swapped = stagingDir.renameTo(targetDir);
                    if (!swapped) {
                        if (backupDir.exists()) backupDir.renameTo(targetDir);
                        deleteRecursive(stagingDir);
                        notifyOtaError("Could not activate update bundle. Keeping current build.");
                        return;
                    }
                    deleteRecursive(backupDir);

                    // Save OTA metadata bound to current APK versionCode
                    SharedPreferences prefs = mContext.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
                    prefs.edit()
                            .putString("ota_version", remoteVersion)
                            .putInt("ota_build", remoteBuild)
                            .putInt("ota_apk_code", getInstalledVersionCode())
                            .putInt("ota_native_code", remoteNativeCode)
                            .putBoolean("ota_active", true)
                            .apply();

                    notifyOtaApplied(remoteVersion);

                    // Smoothly reload WebView on UI thread so new files take effect immediately
                    runOnUiThread(() -> {
                        if (webView != null) {
                            webView.postDelayed(() -> {
                                webView.clearCache(true);
                                File activeIndex = new File(new File(getFilesDir(), "ota_www"), "index.html");
                                if (activeIndex.exists()) {
                                    webView.loadUrl(Uri.fromFile(activeIndex).toString());
                                } else {
                                    webView.loadUrl("file:///android_asset/www/index.html");
                                }
                            }, 1100);
                        }
                    });
                } catch (Exception e) {
                    deleteRecursive(stagingDir);
                    notifyOtaError("Update failed safely. Please try again with stable internet.");
                }
            }).start();
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            runOnUiThread(() -> {
                try {
                    if (url != null && url.startsWith("https://github.com/Tushpendra-Kumar/")) {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        startActivity(intent);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void resetOtaCache() {
            deleteRecursive(new File(getFilesDir(), "ota_www"));
            SharedPreferences prefs = mContext.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            prefs.edit().clear().apply();
            runOnUiThread(() -> {
                if (webView != null) {
                    webView.clearCache(true);
                    webView.loadUrl("file:///android_asset/www/index.html");
                }
            });
        }

        private int getReqCodeForType(String type) {
            if ("workout".equals(type)) return 201;
            if ("hydrate".equals(type)) return 202;
            if ("fuel".equals(type)) return 203;
            return 200;
        }
    }

    private void deliverUpiResultToWeb(int resultCode, String rawResponse) {
        try {
            JSONObject payload = new JSONObject();
            String status = "CANCELLED";
            String txnId = "";
            String approvalRef = "";
            String responseCode = "";
            String respTxnRef = pendingUpiTxnRef;

            if (rawResponse != null && !rawResponse.trim().isEmpty()) {
                String[] pairs = rawResponse.split("&");
                for (String pair : pairs) {
                    String[] kv = pair.split("=", 2);
                    if (kv.length == 2) {
                        String key = kv[0].trim().toLowerCase(Locale.ROOT);
                        String val = kv[1].trim();
                        if ("status".equals(key)) status = val.toUpperCase(Locale.ROOT);
                        else if ("txnid".equals(key)) txnId = val;
                        else if ("approvalrefno".equals(key)) approvalRef = val;
                        else if ("responsecode".equals(key)) responseCode = val;
                        else if ("txnref".equals(key) && !val.isEmpty()) respTxnRef = val;
                    }
                }
            } else if (resultCode == RESULT_CANCELED) {
                status = "CANCELLED";
            }

            payload.put("status", status);
            payload.put("txnId", txnId);
            payload.put("approvalRefNo", approvalRef);
            payload.put("responseCode", responseCode);
            payload.put("txnRef", respTxnRef);
            payload.put("expectedTxnRef", pendingUpiTxnRef);
            payload.put("resultCode", resultCode);

            deliverUpiJson(payload.toString());
        } catch (Exception e) {
            deliverUpiJson("{\"status\":\"ERROR\",\"message\":\"Failed to read payment response.\"}");
        }
    }

    private void deliverUpiJson(String jsonStr) {
        if (webView == null) return;
        String js = "if (window.onNativeUpiResult) { window.onNativeUpiResult(" + jsonStr + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    // =========================================================================
    // LIVE OTA ENGINE HELPERS (Atomic Swap • Zero Data Loss • Safe Offline Mode)
    // =========================================================================
    private boolean isOtaBundleActive() {
        try {
            SharedPreferences prefs = getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            if (!prefs.getBoolean("ota_active", false)) return false;
            int savedApkCode = prefs.getInt("ota_apk_code", -1);
            int currentApkCode = getInstalledVersionCode();
            // If user installed a newer APK manually, ignore older OTA cache automatically
            if (savedApkCode != currentApkCode) return false;
            int savedOtaBuild = prefs.getInt("ota_build", 0);
            if (savedOtaBuild <= BUNDLED_OTA_BUILD_NUMBER) return false;
            File otaIndex = new File(new File(getFilesDir(), "ota_www"), "index.html");
            return otaIndex.exists() && otaIndex.length() > 500;
        } catch (Exception e) {
            return false;
        }
    }

    private int getInstalledVersionCode() {
        try {
            PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return (int) pInfo.getLongVersionCode();
            } else {
                return pInfo.versionCode;
            }
        } catch (Exception e) {
            return 7;
        }
    }

    private String getInstalledVersionName() {
        try {
            PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pInfo.versionName != null ? pInfo.versionName : BUNDLED_OTA_VERSION;
        } catch (Exception e) {
            return BUNDLED_OTA_VERSION;
        }
    }

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            NetworkInfo active = cm.getActiveNetworkInfo();
            return active != null && active.isConnected();
        } catch (Exception e) {
            return false;
        }
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }

    private String httpGetString(String urlStr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (conn.getResponseCode() != 200) return null;
            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
            reader.close();
            return sb.toString();
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean downloadUrlToFile(String urlStr, File destFile) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (conn.getResponseCode() != 200) return false;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(destFile)) {
                byte[] buf = new byte[8192];
                int len;
                while ((len = in.read(buf)) != -1) {
                    out.write(buf, 0, len);
                }
                out.flush();
            }
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void deleteRecursive(File fileOrDir) {
        if (fileOrDir == null || !fileOrDir.exists()) return;
        if (fileOrDir.isDirectory()) {
            File[] children = fileOrDir.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        fileOrDir.delete();
    }

    private void notifyOtaCheckResult(String jsonStr) {
        if (webView == null) return;
        String js = "if (window.onOtaCheckResult) { window.onOtaCheckResult(" + jsonStr + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyOtaProgress(int current, int total, String fileName) {
        if (webView == null) return;
        String safeFile = JSONObject.quote(fileName != null ? fileName : "");
        String js = "if (window.onOtaProgress) { window.onOtaProgress(" + current + "," + total + "," + safeFile + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyOtaApplied(String newVersion) {
        if (webView == null) return;
        String safeVer = JSONObject.quote(newVersion != null ? newVersion : "");
        String js = "if (window.onOtaApplied) { window.onOtaApplied(" + safeVer + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyOtaError(String message) {
        if (webView == null) return;
        String safeMsg = JSONObject.quote(message != null ? message : "Update failed.");
        String js = "if (window.onOtaError) { window.onOtaError(" + safeMsg + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    // =========================================================================
    // GOOGLE AUTHENTICATION BRIDGE (System Browser OAuth + Native Account Picker)
    // =========================================================================
    private void launchLoopbackGoogleAuth() {
        stopAuthServer();
        googleAuthInProgress = true;
        googleAuthDelivered = false;
        pendingGoogleAuthJson = null;

        authServerThread = new Thread(() -> {
            try {
                ServerSocket server = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
                authServerSocket = server;
                final int port = server.getLocalPort();

                runOnUiThread(() -> {
                    try {
                        Uri authUri = Uri.parse("http://localhost:" + port + "/google-auth");
                        Intent chromeIntent = new Intent(Intent.ACTION_VIEW, authUri);
                        chromeIntent.setPackage("com.android.chrome");
                        chromeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        try {
                            startActivity(chromeIntent);
                        } catch (ActivityNotFoundException ex) {
                            Intent fallbackIntent = new Intent(Intent.ACTION_VIEW, authUri);
                            fallbackIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(fallbackIntent);
                        }
                    } catch (Exception e) {
                        googleAuthInProgress = false;
                        stopAuthServer();
                        launchDeviceGoogleAccountPicker();
                    }
                });

                while (authServerSocket == server && !server.isClosed()) {
                    try {
                        Socket client = server.accept();
                        new Thread(() -> handleAuthSocket(client)).start();
                    } catch (Exception acceptEx) {
                        break;
                    }
                }
            } catch (Exception e) {
                googleAuthInProgress = false;
                runOnUiThread(this::launchDeviceGoogleAccountPicker);
            }
        });
        authServerThread.start();
    }

    private void handleAuthSocket(Socket client) {
        try (Socket sock = client) {
            sock.setSoTimeout(8000);
            InputStream in = sock.getInputStream();
            OutputStream out = sock.getOutputStream();

            StringBuilder headerBuf = new StringBuilder();
            int prev = -1, curr;
            int crlfCount = 0;
            while ((curr = in.read()) != -1) {
                headerBuf.append((char) curr);
                if (curr == '\n') {
                    if (prev == '\r') {
                        crlfCount++;
                        if (crlfCount == 2) break;
                    }
                } else if (curr != '\r') {
                    crlfCount = 0;
                }
                prev = curr;
                if (headerBuf.length() > 16384) break;
            }

            String headersRaw = headerBuf.toString();
            String[] lines = headersRaw.split("\r\n");
            if (lines.length == 0) return;

            String requestLine = lines[0];
            String[] parts = requestLine.split(" ");
            String method = parts.length > 0 ? parts[0].toUpperCase(Locale.ROOT) : "GET";
            String path = parts.length > 1 ? parts[1] : "/";
            int qIdx = path.indexOf('?');
            if (qIdx >= 0) path = path.substring(0, qIdx);

            int contentLength = 0;
            for (String line : lines) {
                if (line.toLowerCase(Locale.ROOT).startsWith("content-length:")) {
                    try {
                        contentLength = Integer.parseInt(line.substring(15).trim());
                    } catch (Exception ignored) {}
                }
            }

            String body = "";
            if (contentLength > 0 && contentLength < 65536) {
                byte[] bodyBytes = new byte[contentLength];
                int readTotal = 0;
                while (readTotal < contentLength) {
                    int n = in.read(bodyBytes, readTotal, contentLength - readTotal);
                    if (n < 0) break;
                    readTotal += n;
                }
                body = new String(bodyBytes, 0, readTotal, StandardCharsets.UTF_8);
            }

            if ("OPTIONS".equals(method)) {
                byte[] resp = ("HTTP/1.1 204 No Content\r\n"
                        + "Access-Control-Allow-Origin: *\r\n"
                        + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
                        + "Access-Control-Allow-Headers: Content-Type\r\n"
                        + "Connection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8);
                out.write(resp);
                out.flush();
                return;
            }

            if ("POST".equals(method) && "/callback".equals(path)) {
                pendingGoogleAuthJson = body;
                googleAuthInProgress = false;
                byte[] okBytes = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 200 OK\r\n"
                        + "Content-Type: application/json; charset=utf-8\r\n"
                        + "Access-Control-Allow-Origin: *\r\n"
                        + "Cache-Control: no-store\r\n"
                        + "Content-Length: " + okBytes.length + "\r\n"
                        + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.UTF_8));
                out.write(okBytes);
                out.flush();

                if (!googleAuthDelivered && body != null && !body.trim().isEmpty()) {
                    deliverGoogleAuthSuccess(body);
                }
                return;
            }

            if ("/google-auth".equals(path) || "/".equals(path)) {
                byte[] htmlBytes = buildGoogleAuthHtml().getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 200 OK\r\n"
                        + "Content-Type: text/html; charset=utf-8\r\n"
                        + "Cache-Control: no-store, no-cache\r\n"
                        + "Content-Length: " + htmlBytes.length + "\r\n"
                        + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.UTF_8));
                out.write(htmlBytes);
                out.flush();
                return;
            }

            byte[] notFound = "Not Found".getBytes(StandardCharsets.UTF_8);
            String hdr = "HTTP/1.1 404 Not Found\r\nContent-Length: " + notFound.length + "\r\nConnection: close\r\n\r\n";
            out.write(hdr.getBytes(StandardCharsets.UTF_8));
            out.write(notFound);
            out.flush();
        } catch (Exception ignored) {}
    }

    private String buildGoogleAuthHtml() {
        return "<!DOCTYPE html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1,maximum-scale=1'>"
                + "<title>Sign in with Google — Gym Plan</title>"
                + "<style>"
                + "*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;}"
                + "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;"
                + "background:linear-gradient(180deg,#f7f8fc 0%,#eef1fa 100%);color:#0f172a;}"
                + ".card{width:100%;max-width:390px;background:#fff;border-radius:26px;padding:28px 22px;text-align:center;"
                + "box-shadow:0 18px 42px rgba(135,148,178,.24),0 2px 8px rgba(15,23,42,.05);}"
                + ".title{font-size:1.35rem;font-weight:800;margin:12px 0 6px;letter-spacing:-.02em;}"
                + ".sub{font-size:.86rem;color:#526071;line-height:1.45;margin:0 0 22px;}"
                + ".btn{width:100%;padding:15px 18px;border-radius:999px;border:1px solid #e2e8f0;background:#fff;"
                + "color:#0f172a;font-size:.96rem;font-weight:600;display:flex;align-items:center;justify-content:center;gap:10px;"
                + "cursor:pointer;box-shadow:0 6px 20px rgba(148,163,184,.2);}"
                + ".btn:disabled{opacity:.6;cursor:wait;}"
                + ".btn-dark{background:#0f172a;color:#fff;border-color:#0f172a;margin-top:10px;text-decoration:none;}"
                + ".btn-sec{background:#f1f5f9;color:#334155;border-color:#e2e8f0;margin-top:10px;font-size:.85rem;padding:12px;text-decoration:none;}"
                + ".msg{margin-top:14px;font-size:.82rem;color:#475569;min-height:20px;}"
                + ".err{color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:10px;margin-top:14px;font-size:.8rem;display:none;}"
                + "</style>"
                + "<script src='https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js'></script>"
                + "<script src='https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js'></script>"
                + "</head><body>"
                + "<div class='card'>"
                + "<svg viewBox='0 0 24 24' width='38' height='38'>"
                + "<path fill='#4285F4' d='M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z'/>"
                + "<path fill='#34A853' d='M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.27v3.15C3.25 21.31 7.31 24 12 24z'/>"
                + "<path fill='#FBBC05' d='M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.27C.46 8.2 0 10.04 0 12s.46 3.8 1.27 5.42l4.01-3.15z'/>"
                + "<path fill='#EA4335' d='M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.27 6.58l4.01 3.15c.95-2.83 3.6-4.98 6.72-4.98z'/>"
                + "</svg>"
                + "<h1 class='title'>Gym Plan Google Sign-In</h1>"
                + "<p class='sub'>Tap below to choose your Google account and securely sync your workouts.</p>"
                + "<button id='goBtn' class='btn' onclick='startAuth()'>"
                + "<span>Continue with Google</span></button>"
                + "<div id='statusMsg' class='msg'></div>"
                + "<div id='errBox' class='err'></div>"
                + "<a id='returnBtn' href='gymplan://auth?status=ok' class='btn btn-dark' style='display:none;'>Return to Gym Plan</a>"
                + "<a href='gymplan://auth?status=fallback_picker' class='btn btn-sec'>Or Pick Google Account from Phone</a>"
                + "</div>"
                + "<script>"
                + "firebase.initializeApp({"
                + "apiKey:'AIzaSyCFcS72VEpqeH6rEkaKTLPLy15wXNTPukU',"
                + "authDomain:'codebytushu-gym.firebaseapp.com',"
                + "projectId:'codebytushu-gym'"
                + "});"
                + "async function finishUser(u){"
                + "  document.getElementById('statusMsg').textContent='Connecting '+u.email+' to Gym Plan...';"
                + "  var idToken = await u.getIdToken(true);"
                + "  await fetch('/callback',{method:'POST',headers:{'Content-Type':'application/json'},"
                + "    body:JSON.stringify({uid:u.uid,email:u.email,displayName:u.displayName||u.email.split('@')[0],"
                + "      photoUrl:u.photoURL||'',idToken:idToken,refreshToken:u.refreshToken||''})});"
                + "  document.getElementById('returnBtn').style.display='flex';"
                + "  window.location.href='gymplan://auth?status=ok';"
                + "}"
                + "firebase.auth().getRedirectResult().then(function(r){if(r&&r.user){finishUser(r.user);}}).catch(function(){});"
                + "async function startAuth(){"
                + "  var btn=document.getElementById('goBtn'); var err=document.getElementById('errBox'); err.style.display='none';"
                + "  btn.disabled=true; document.getElementById('statusMsg').textContent='Opening Google Account selector...';"
                + "  try{"
                + "    var p=new firebase.auth.GoogleAuthProvider();"
                + "    p.setCustomParameters({prompt:'select_account'});"
                + "    var res=await firebase.auth().signInWithPopup(p);"
                + "    if(res&&res.user){await finishUser(res.user);}"
                + "  }catch(e){"
                + "    btn.disabled=false; document.getElementById('statusMsg').textContent='';"
                + "    err.style.display='block'; err.textContent=(e&&e.message)?e.message:'Popup blocked. Try phone picker below.';"
                + "  }"
                + "}"
                + "</script></body></html>";
    }

    private void stopAuthServer() {
        ServerSocket s = authServerSocket;
        authServerSocket = null;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private void launchDeviceGoogleAccountPicker() {
        try {
            Intent pickerIntent = AccountManager.newChooseAccountIntent(
                    null,
                    null,
                    new String[]{"com.google"},
                    null,
                    null,
                    null,
                    null
            );
            googleAccountPickerLauncher.launch(pickerIntent);
        } catch (Exception e) {
            deliverGoogleAuthError("No Google account picker available on this device.");
        }
    }

    private void deliverGoogleAuthSuccess(String jsonStr) {
        if (webView == null || googleAuthDelivered) return;
        googleAuthDelivered = true;
        String js = "if (window.onNativeGoogleAuthSuccess) { window.onNativeGoogleAuthSuccess(" + jsonStr + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void deliverGoogleAuthError(String msg) {
        if (webView == null) return;
        String safe = JSONObject.quote(msg != null ? msg : "Google Sign-In failed.");
        String js = "if (window.onNativeGoogleAuthError) { window.onNativeGoogleAuthError(" + safe + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void deliverGoogleAuthCancelled() {
        if (webView == null) return;
        String js = "if (window.onNativeGoogleAuthCancelled) { window.onNativeGoogleAuthCancelled(); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}
