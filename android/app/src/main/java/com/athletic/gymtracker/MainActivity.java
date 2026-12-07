package com.athletic.gymtracker;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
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
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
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
import java.net.URL;
import java.net.URLEncoder;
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
    private ActivityResultLauncher<Intent> googleSignInLauncher;
    private GoogleSignInClient googleSignInClient;
    private static final String FIREBASE_WEB_API_KEY = "AIzaSyCFcS72VEpqeH6rEkaKTLPLy15wXNTPukU";

    // In-App APK Self-Update State (FileProvider + Permission Resume)
    private File pendingApkInstallFile = null;
    private long pendingApkVersionCode = 0L;
    private String pendingApkVersionName = "";
    private volatile boolean waitingInstallPermissionResume = false;

    // Live OTA & GitHub Releases Configuration (Tushpendra-Kumar/my-gym-plan)
    private static final String OTA_RAW_BASE = "https://raw.githubusercontent.com/Tushpendra-Kumar/my-gym-plan/main/";
    private static final String OTA_MANIFEST_URL = OTA_RAW_BASE + "ota-manifest.json";
    private static final String OTA_RELEASES_URL = "https://github.com/Tushpendra-Kumar/my-gym-plan/releases/latest";
    private static final int BUNDLED_OTA_BUILD_NUMBER = 31;
    private static final String BUNDLED_OTA_VERSION = "0.07.8";
    private static final String OTA_PREFS = "tushu_ota_state";
    private static final String MEMBERSHIP_PREFS = "tushu_membership_state";
    private static final String KEY_PRO_ACTIVE = "is_pro_member";
    private static final String ALIAS_UNPRO = "com.athletic.gymtracker.LauncherUnproAlias";
    private static final String ALIAS_PRO = "com.athletic.gymtracker.LauncherProAlias";

    private void applyTaskDescriptionIcon(boolean isPro) {
        try {
            int iconRes = isPro ? R.mipmap.ic_launcher_pro : R.mipmap.ic_launcher;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                setTaskDescription(new ActivityManager.TaskDescription(
                        getString(R.string.app_name),
                        iconRes,
                        0xFF111111
                ));
            } else {
                setTaskDescription(new ActivityManager.TaskDescription(
                        getString(R.string.app_name),
                        BitmapFactory.decodeResource(getResources(), iconRes),
                        0xFF111111
                ));
            }
        } catch (Exception ignored) {}
    }

    private void applyLauncherAlias(boolean isPro) {
        try {
            PackageManager pm = getApplicationContext().getPackageManager();
            String pkg = getApplicationContext().getPackageName();
            ComponentName unproComp = new ComponentName(pkg, ALIAS_UNPRO);
            ComponentName proComp = new ComponentName(pkg, ALIAS_PRO);

            int proState = pm.getComponentEnabledSetting(proComp);
            int unproState = pm.getComponentEnabledSetting(unproComp);

            boolean alreadyPro = (proState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
                    && (unproState == PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
            boolean alreadyUnpro = (proState == PackageManager.COMPONENT_ENABLED_STATE_DISABLED || proState == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT)
                    && (unproState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED || unproState == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT);

            if ((isPro && alreadyPro) || (!isPro && alreadyUnpro)) {
                return;
            }

            // Enable target alias first before disabling previous alias so launcher keeps shortcut intact
            ComponentName enableComp = isPro ? proComp : unproComp;
            ComponentName disableComp = isPro ? unproComp : proComp;

            pm.setComponentEnabledSetting(
                    enableComp,
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP
            );
            pm.setComponentEnabledSetting(
                    disableComp,
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP
            );
        } catch (Exception ignored) {}
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Enforce Recents/Task Switcher bar & dynamic Pro/Unpro icon
        boolean savedProMember = getSharedPreferences(MEMBERSHIP_PREFS, Context.MODE_PRIVATE)
                .getBoolean(KEY_PRO_ACTIVE, false);
        applyTaskDescriptionIcon(savedProMember);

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

        // Initialize Native In-App Google Sign-In Client (from google-services.json)
        try {
            GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                    .requestIdToken(getString(R.string.default_web_client_id))
                    .requestEmail()
                    .requestProfile()
                    .build();
            googleSignInClient = GoogleSignIn.getClient(this, gso);
        } catch (Exception ignored) {}

        // Register Native In-App Google Sign-In ActivityResultLauncher
        googleSignInLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                    try {
                        GoogleSignInAccount account = task.getResult(ApiException.class);
                        if (account != null) {
                            handleNativeGoogleAccount(account);
                        } else {
                            deliverGoogleAuthCancelled();
                        }
                    } catch (ApiException e) {
                        int code = e.getStatusCode();
                        if (code == 12501 || code == 12502) {
                            deliverGoogleAuthCancelled();
                        } else if (code == 10) {
                            deliverGoogleAuthError(
                                    "Google Sign-In SHA-1 setup incomplete (Code 10). Add SHA-1 78:4A:4F:29:C8:C4:9B:45:54:95:7B:39:A4:DA:03:9B:03:2C:A9:62 for com.codebytushu.gymplan in Firebase Console."
                            );
                        } else {
                            deliverGoogleAuthError("Google Sign-In failed (Code " + code + "). Check internet and try again.");
                        }
                    } catch (Exception ex) {
                        deliverGoogleAuthError("Google Sign-In error: " + ex.getMessage());
                    }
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
        // Strip "; wv" token so Cashfree checkout renders installed UPI apps cleanly
        try {
            String ua = settings.getUserAgentString();
            if (ua != null && ua.contains("; wv")) {
                settings.setUserAgentString(ua.replace("; wv", ""));
            }
        } catch (Exception ignored) {}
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
                if (url != null && (url.startsWith("upi:") || url.startsWith("tez:") || url.startsWith("phonepe:") || url.startsWith("paytmmp:") || url.startsWith("bhim:"))) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        if (intent.resolveActivity(getPackageManager()) != null) {
                            startActivity(intent);
                        }
                    } catch (Exception ignored) {}
                    return true;
                }
                if (url != null && url.startsWith("intent://")) {
                    try {
                        Intent intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                        if (intent != null) {
                            intent.removeExtra("browser_fallback_url");
                            if (intent.resolveActivity(getPackageManager()) != null) {
                                startActivity(intent);
                            }
                        }
                    } catch (Exception ignored) {}
                    return true;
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
        if (data != null && "gymplan".equals(data.getScheme()) && "pro-paid".equals(data.getHost())) {
            String orderId = data.getQueryParameter("order_id");
            if (orderId != null && !orderId.trim().isEmpty()) {
                String safeOrderId = orderId.trim().replaceAll("[^A-Za-z0-9_-]", "");
                if (!safeOrderId.isEmpty()) {
                    String js = "if (window.handleCashfreeReturnOrder) { window.handleCashfreeReturnOrder('" + safeOrderId + "'); }";
                    webView.post(() -> webView.evaluateJavascript(js, null));
                }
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
        // Auto-resume APK installation when returning from Settings with Unknown Sources permission enabled
        if (waitingInstallPermissionResume && pendingApkInstallFile != null && pendingApkInstallFile.exists()) {
            if (OtaUpdateManager.canInstallPackages(this)) {
                waitingInstallPermissionResume = false;
                notifyApkOtaReadyToInstall(pendingApkVersionName, pendingApkVersionCode);
                OtaUpdateManager.launchApkInstaller(this, pendingApkInstallFile);
            }
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.onPause();
        }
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
            runOnUiThread(() -> {
                if (googleSignInClient == null) {
                    deliverGoogleAuthError("Google Sign-In client not initialized.");
                    return;
                }
                // Sign out cached Play Services selection first so user always gets the in-app account chooser
                googleSignInClient.signOut().addOnCompleteListener(MainActivity.this, task -> {
                    try {
                        googleSignInLauncher.launch(googleSignInClient.getSignInIntent());
                    } catch (Exception e) {
                        deliverGoogleAuthError("Unable to open Google Sign-In dialog.");
                    }
                });
            });
        }

        @JavascriptInterface
        public void signOutGoogle() {
            runOnUiThread(() -> {
                if (googleSignInClient != null) {
                    googleSignInClient.signOut();
                }
            });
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
                    String safeAmount = (amount != null && !amount.trim().isEmpty()) ? amount.trim() : "5.00";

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
                        Intent chooser = Intent.createChooser(upiIntent, "Pay ₹5 to CodeByTushu via UPI");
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
        public String getApkOtaStartupInfo() {
            return OtaUpdateManager.getStartupState(mContext).toString();
        }

        @JavascriptInterface
        public void acknowledgeJustUpdated() {
            OtaUpdateManager.acknowledgeJustUpdated(mContext);
        }

        @JavascriptInterface
        public void checkForApkUpdate() {
            OtaUpdateManager.checkForUpdates(mContext, result -> notifyApkOtaCheckResult(result.toString()));
        }

        @JavascriptInterface
        public void downloadAndInstallApkUpdate(long expectedVersionCode, String manifestApkUrl, String remoteVersionName) {
            pendingApkVersionCode = expectedVersionCode;
            pendingApkVersionName = remoteVersionName != null ? remoteVersionName : "";
            OtaUpdateManager.downloadApkWithGuard(mContext, expectedVersionCode, manifestApkUrl, new OtaUpdateManager.DownloadCallback() {
                @Override
                public void onProgress(int percent, double downloadedMb, double totalMb, String mirrorLabel) {
                    notifyApkOtaDownloadProgress(percent, downloadedMb, totalMb, mirrorLabel);
                }

                @Override
                public void onVerifiedReady(File apkFile, long archiveVersionCode) {
                    pendingApkInstallFile = apkFile;
                    pendingApkVersionCode = archiveVersionCode;
                    runOnUiThread(() -> {
                        if (!OtaUpdateManager.canInstallPackages(MainActivity.this)) {
                            waitingInstallPermissionResume = true;
                            notifyApkOtaNeedsPermission(pendingApkVersionName, archiveVersionCode);
                        } else {
                            waitingInstallPermissionResume = false;
                            notifyApkOtaReadyToInstall(pendingApkVersionName, archiveVersionCode);
                            OtaUpdateManager.launchApkInstaller(MainActivity.this, apkFile);
                        }
                    });
                }

                @Override
                public void onError(String message) {
                    notifyApkOtaDownloadError(message);
                }
            });
        }

        @JavascriptInterface
        public void openInstallPermissionSettings() {
            runOnUiThread(() -> {
                try {
                    waitingInstallPermissionResume = true;
                    startActivity(OtaUpdateManager.buildInstallPermissionIntent(MainActivity.this));
                } catch (Exception e) {
                    waitingInstallPermissionResume = false;
                    notifyApkOtaDownloadError("Unable to open Install Unknown Apps settings.");
                }
            });
        }

        @JavascriptInterface
        public void launchDownloadedApkInstall() {
            runOnUiThread(() -> {
                if (pendingApkInstallFile == null || !pendingApkInstallFile.exists()) {
                    notifyApkOtaDownloadError("Downloaded APK not found. Please re-download.");
                    return;
                }
                if (!OtaUpdateManager.canInstallPackages(MainActivity.this)) {
                    waitingInstallPermissionResume = true;
                    notifyApkOtaNeedsPermission(pendingApkVersionName, pendingApkVersionCode);
                    return;
                }
                boolean launched = OtaUpdateManager.launchApkInstaller(MainActivity.this, pendingApkInstallFile);
                if (!launched) {
                    notifyApkOtaDownloadError("Could not launch Android package installer.");
                }
            });
        }

        @JavascriptInterface
        public void syncMembershipIcon(boolean isPro) {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences(MEMBERSHIP_PREFS, Context.MODE_PRIVATE);
                prefs.edit().putBoolean(KEY_PRO_ACTIVE, isPro).apply();
            } catch (Exception ignored) {}
            runOnUiThread(() -> {
                applyTaskDescriptionIcon(isPro);
                applyLauncherAlias(isPro);
            });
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
                    if (url != null && (url.startsWith("https://github.com/Tushpendra-Kumar/")
                            || url.startsWith("https://my-gym-plan-vercel-web.vercel.app"))) {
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
    // NATIVE IN-APP GOOGLE SIGN-IN + FIREBASE IDP TOKEN EXCHANGE
    // =========================================================================
    private void handleNativeGoogleAccount(GoogleSignInAccount account) {
        final String googleIdToken = account.getIdToken();
        final String email = account.getEmail() != null ? account.getEmail() : "";
        final String displayName = account.getDisplayName() != null ? account.getDisplayName()
                : (email.contains("@") ? email.substring(0, email.indexOf('@')) : "Athlete");
        final String photoUrl = account.getPhotoUrl() != null ? account.getPhotoUrl().toString() : "";

        if (googleIdToken == null || googleIdToken.trim().isEmpty()) {
            deliverGoogleAuthError("Google ID Token missing. Verify Web Client ID & SHA-1 in Firebase Console.");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL("https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=" + FIREBASE_WEB_API_KEY);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(12000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");

                JSONObject reqBody = new JSONObject();
                reqBody.put("postBody", "id_token=" + URLEncoder.encode(googleIdToken, "UTF-8") + "&providerId=google.com");
                reqBody.put("requestUri", "http://localhost");
                reqBody.put("returnIdpCredential", true);
                reqBody.put("returnSecureToken", true);

                byte[] outBytes = reqBody.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(outBytes);
                    os.flush();
                }

                int code = conn.getResponseCode();
                InputStream respStream = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                BufferedReader reader = new BufferedReader(new InputStreamReader(respStream, StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
                reader.close();

                JSONObject fbResp = new JSONObject(sb.toString());
                if (code >= 200 && code < 300 && fbResp.has("idToken")) {
                    JSONObject payload = new JSONObject();
                    payload.put("uid", fbResp.optString("localId", ""));
                    payload.put("email", fbResp.optString("email", email));
                    payload.put("displayName", fbResp.optString("displayName", displayName));
                    payload.put("photoUrl", fbResp.optString("photoUrl", photoUrl));
                    payload.put("idToken", fbResp.optString("idToken", ""));
                    payload.put("refreshToken", fbResp.optString("refreshToken", ""));
                    payload.put("expiresIn", fbResp.optString("expiresIn", "3600"));
                    deliverGoogleAuthSuccess(payload.toString());
                } else {
                    String errMsg = "Firebase Google Sign-In failed.";
                    if (fbResp.has("error")) {
                        errMsg = fbResp.getJSONObject("error").optString("message", errMsg);
                    }
                    deliverGoogleAuthError(errMsg);
                }
            } catch (Exception e) {
                deliverGoogleAuthError("Unable to verify Google account with Firebase. Please check internet.");
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private void deliverGoogleAuthSuccess(String jsonStr) {
        if (webView == null) return;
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

    private void notifyApkOtaCheckResult(String jsonStr) {
        if (webView == null) return;
        String js = "if (window.onApkOtaCheckResult) { window.onApkOtaCheckResult(" + jsonStr + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyApkOtaDownloadProgress(int pct, double dlMb, double totMb, String mirrorLabel) {
        if (webView == null) return;
        String safeMirror = JSONObject.quote(mirrorLabel != null ? mirrorLabel : "Mirror");
        String js = String.format(Locale.US,
                "if (window.onApkOtaDownloadProgress) { window.onApkOtaDownloadProgress(%d, %.2f, %.2f, %s); }",
                pct, dlMb, totMb, safeMirror);
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyApkOtaNeedsPermission(String verName, long verCode) {
        if (webView == null) return;
        String safeVer = JSONObject.quote(verName != null ? verName : "");
        String js = "if (window.onApkOtaNeedsPermission) { window.onApkOtaNeedsPermission(" + safeVer + "," + verCode + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyApkOtaReadyToInstall(String verName, long verCode) {
        if (webView == null) return;
        String safeVer = JSONObject.quote(verName != null ? verName : "");
        String js = "if (window.onApkOtaReadyToInstall) { window.onApkOtaReadyToInstall(" + safeVer + "," + verCode + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void notifyApkOtaDownloadError(String msg) {
        if (webView == null) return;
        String safeMsg = JSONObject.quote(msg != null ? msg : "Download failed.");
        String js = "if (window.onApkOtaDownloadError) { window.onApkOtaDownloadError(" + safeMsg + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}
