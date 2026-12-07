// ============================================================
// GYM PLAN — IN-APP APK SELF-UPDATE & LIVE OTA SYSTEM
// Repo: https://github.com/Tushpendra-Kumar/my-gym-plan
// Supports: Multi-Mirror Uncached APK Self-Update (FileProvider)
//           + Stale-CDN VersionCode Guard + Web OTA Fallback
// Preserves 100% Offline Mode & All Local Workout/Habit Data
// ============================================================

(function (global) {
  'use strict';

  var OTA_CONFIG = {
    repo: 'Tushpendra-Kumar/my-gym-plan',
    branch: 'main',
    liveSiteBase: 'https://codebytushu.com',
    bundledVersion: '0.07.8',
    bundledBuildNumber: 31,
    bundledNativeCode: 23,
    manifestUrl: 'https://raw.githubusercontent.com/Tushpendra-Kumar/my-gym-plan/main/ota-manifest.json',
    releasesUrl: 'https://github.com/Tushpendra-Kumar/my-gym-plan/releases/latest',
    versionMirrors: [
      'https://api.github.com/repos/Tushpendra-Kumar/my-gym-plan/contents/public/apk/version.json?ref=main',
      'https://codebytushu.com/apk/version.json',
      'https://raw.githubusercontent.com/Tushpendra-Kumar/my-gym-plan/main/public/apk/version.json',
      'https://cdn.jsdelivr.net/gh/Tushpendra-Kumar/my-gym-plan@main/public/apk/version.json'
    ]
  };

  // Legacy + Personal Dashboard card state
  var otaUiState = {
    status: 'idle',
    currentVersion: OTA_CONFIG.bundledVersion,
    currentBuildNumber: OTA_CONFIG.bundledBuildNumber,
    currentNativeCode: OTA_CONFIG.bundledNativeCode,
    hasOtaActive: false,
    remoteVersion: '',
    remoteBuildNumber: 0,
    releasedAt: '',
    notes: '',
    releaseUrl: OTA_CONFIG.releasesUrl,
    progressCurrent: 0,
    progressTotal: 0,
    progressFile: '',
    message: ''
  };

  // Full OtaUpdateDialog state machine:
  // 'Hidden' | 'Checking' | 'UpToDate' | 'UpdateAvailable' | 'Downloading'
  // | 'NeedsInstallPermission' | 'ReadyRestartOrInstall' | 'JustUpdated' | 'Error'
  var dialogState = {
    uiState: 'Hidden',
    installedVersionCode: OTA_CONFIG.bundledNativeCode,
    installedVersionName: OTA_CONFIG.bundledVersion,
    availableUpdate: null, // Holds full check result when remoteCode > installedCode
    lastCheckInfo: null,   // Holds latest check result (UpToDate or UpdateAvailable)
    checkedAtIso: '',
    checkedSource: '',
    downloadPercent: 0,
    downloadedMb: 0,
    totalMb: 0,
    downloadMirror: '',
    readyVersionName: '',
    readyVersionCode: 0,
    justUpdatedInfo: null,
    errorMessage: '',
    silentStartupPending: false
  };

  function safeEsc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatShortTimestamp(iso) {
    if (!iso) return 'Just now';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleString([], {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return String(iso);
    }
  }

  function isNativeAndroidApkOta() {
    return typeof global.Android !== 'undefined' &&
      global.Android !== null &&
      typeof global.Android.checkForApkUpdate === 'function';
  }

  function isNativeAndroidOta() {
    return typeof global.Android !== 'undefined' &&
      global.Android !== null &&
      typeof global.Android.checkForOtaUpdate === 'function';
  }

  function refreshLocalBuildInfo() {
    if (typeof global.Android !== 'undefined' && global.Android !== null && typeof global.Android.getAppBuildInfo === 'function') {
      try {
        var info = JSON.parse(global.Android.getAppBuildInfo());
        if (info) {
          otaUiState.currentVersion = info.otaVersion || info.versionName || OTA_CONFIG.bundledVersion;
          otaUiState.currentBuildNumber = Number(info.otaBuildNumber || OTA_CONFIG.bundledBuildNumber);
          otaUiState.currentNativeCode = Number(info.versionCode || OTA_CONFIG.bundledNativeCode);
          otaUiState.hasOtaActive = Boolean(info.hasOtaActive);

          dialogState.installedVersionCode = Number(info.versionCode || OTA_CONFIG.bundledNativeCode);
          dialogState.installedVersionName = String(info.versionName || OTA_CONFIG.bundledVersion);
        }
      } catch (e) {}
    }

    if (typeof document !== 'undefined') {
      var badges = document.querySelectorAll('.app-version-badge');
      for (var b = 0; b < badges.length; b++) {
        badges[b].textContent = 'v' + otaUiState.currentVersion;
      }
    }
  }

  function updateHeaderIndicatorDot() {
    if (typeof document === 'undefined') return;
    var dot = document.getElementById('headerOtaDot');
    var btn = document.getElementById('btnHeaderOtaUpdate');
    var hasUpdate = Boolean(dialogState.availableUpdate);
    if (dot) {
      dot.style.display = hasUpdate ? 'block' : 'none';
    }
    if (btn) {
      btn.title = hasUpdate
        ? ('Update available: v' + (dialogState.availableUpdate.remoteVersionName || ''))
        : 'Check App Updates';
    }
  }

  function renderHomeUpdateBanner() {
    if (typeof document === 'undefined') return;
    var homeSlot = document.getElementById('homeOtaBannerSlot');
    if (!homeSlot) return;

    if (dialogState.availableUpdate) {
      var upd = dialogState.availableUpdate;
      var verName = upd.remoteVersionName || '';
      var notesText = upd.notes || 'New version ready to download and install right inside the app.';
      homeSlot.innerHTML = '' +
        '<div class="home-ota-notice-banner" style="background:#0f172a; color:#ffffff; padding:12px 14px; border-radius:14px; margin-bottom:14px; display:flex; align-items:center; justify-content:space-between; gap:10px; box-shadow:0 6px 18px rgba(15,23,42,0.16);">' +
          '<div style="overflow:hidden;">' +
            '<div style="font-size:0.84rem; font-weight:700;">✨ App Update Ready (v' + safeEsc(verName) + ')</div>' +
            '<div style="font-size:0.72rem; opacity:0.82; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">' + safeEsc(notesText) + '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" style="background:#ffffff; color:#0f172a; font-size:0.75rem; font-weight:700; padding:7px 12px; border-radius:8px; flex-shrink:0; border:none; cursor:pointer;" onclick="openOtaUpdateDialog()">Update</button>' +
        '</div>';
    } else if (otaUiState.status === 'ota_available') {
      homeSlot.innerHTML = '' +
        '<div class="home-ota-notice-banner" style="background:#000000; color:#ffffff; padding:12px 16px; border-radius:14px; margin-bottom:14px; display:flex; align-items:center; justify-content:space-between; gap:10px; box-shadow:0 4px 14px rgba(0,0,0,0.12);">' +
          '<div>' +
            '<div style="font-size:0.84rem; font-weight:700;">✨ New Update (v' + safeEsc(otaUiState.remoteVersion) + ') Available!</div>' +
            '<div style="font-size:0.72rem; opacity:0.8;">' + safeEsc(otaUiState.notes || 'Tap to install live bundle.') + '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" style="background:#ffffff; color:#000000; font-size:0.75rem; font-weight:700; padding:7px 12px; border-radius:8px; flex-shrink:0;" onclick="installLiveOtaUpdate()">Install</button>' +
        '</div>';
    } else {
      homeSlot.innerHTML = '';
    }
  }

  function renderReleaseCardHtml(rel, isLatest) {
    if (!rel) return '';
    var points = Array.isArray(rel.points) ? rel.points : [];
    var listHtml = '';
    if (points.length > 0) {
      listHtml = '<ul class="ota-release-points">';
      for (var i = 0; i < points.length; i++) {
        listHtml += '<li>' + safeEsc(points[i]) + '</li>';
      }
      listHtml += '</ul>';
    }
    var badgeLabel = isLatest ? 'LATEST' : ('v' + safeEsc(rel.versionName || '') + ' (Code ' + safeEsc(rel.versionCode) + ')');
    var dateLabel = rel.updatedAt ? formatShortTimestamp(rel.updatedAt) : '';

    return '' +
      '<div class="ota-release-card ' + (isLatest ? 'is-latest' : '') + '">' +
        '<div class="ota-release-header">' +
          '<span class="ota-release-pill ' + (isLatest ? 'latest' : 'missed') + '">' + badgeLabel + '</span>' +
          '<span style="font-size:0.72rem; font-weight:700; color:#0f172a;">v' + safeEsc(rel.versionName || '') +
            (dateLabel ? (' • ' + safeEsc(dateLabel)) : '') +
          '</span>' +
        '</div>' +
        listHtml +
      '</div>';
  }

  function renderOtaUpdateDialog() {
    if (typeof document === 'undefined') return;
    var modal = document.getElementById('otaUpdateModal');
    var body = document.getElementById('otaUpdateDialogBody');
    var headerTitle = document.getElementById('otaDialogHeaderTitle');
    if (!modal || !body) return;

    if (dialogState.uiState === 'Hidden') {
      if (typeof global.closeModal === 'function') {
        global.closeModal('otaUpdateModal');
      } else {
        modal.classList.remove('open');
      }
      return;
    }

    if (typeof global.openModal === 'function') {
      global.openModal('otaUpdateModal');
    } else {
      modal.classList.add('open');
    }

    var state = dialogState.uiState;

    if (state === 'Checking') {
      if (headerTitle) headerTitle.textContent = 'Checking for Updates';
      body.innerHTML = '' +
        '<div class="ota-dialog-hero">' +
          '<div class="ota-dialog-badge-circle" style="background:#eff6ff; color:#2563eb;">' +
            '<span class="ota-spinner" style="width:24px; height:24px; border-width:3px;"></span>' +
          '</div>' +
          '<h4 style="font-size:1.05rem; font-weight:800; color:#0f172a; margin:0 0 6px;">Checking Live Update Channels...</h4>' +
          '<p style="font-size:0.80rem; color:#64748b; margin:0; line-height:1.45;">' +
            'Querying uncached mirrors (GitHub API, Live Site, Raw &amp; jsDelivr)...' +
          '</p>' +
        '</div>';
      return;
    }

    if (state === 'UpToDate') {
      if (headerTitle) headerTitle.textContent = 'App Is Up To Date';
      var serverInfo = dialogState.lastCheckInfo || {};
      var serverVerText = serverInfo.remoteVersionName
        ? ('v' + serverInfo.remoteVersionName + ' (Code ' + serverInfo.remoteVersionCode + ')')
        : ('v' + dialogState.installedVersionName + ' (Code ' + dialogState.installedVersionCode + ')');

      body.innerHTML = '' +
        '<div class="ota-dialog-hero">' +
          '<div class="ota-dialog-badge-circle" style="background:#ecfdf5; color:#059669; border:1.5px solid #a7f3d0;">' +
            '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' +
          '</div>' +
          '<h4 style="font-size:1.08rem; font-weight:800; color:#0f172a; margin:0 0 4px;">You\'re on the Latest Version</h4>' +
          '<p style="font-size:0.78rem; color:#64748b; margin:0;">Checked via ' + safeEsc(dialogState.checkedSource || 'GitHub') + ' • ' + safeEsc(formatShortTimestamp(dialogState.checkedAtIso)) + '</p>' +
        '</div>' +
        '<div class="ota-dialog-version-row">' +
          '<span style="color:#64748b; font-weight:600;">Installed Build</span>' +
          '<strong style="color:#0f172a;">v' + safeEsc(dialogState.installedVersionName) + ' (Code ' + safeEsc(dialogState.installedVersionCode) + ')</strong>' +
        '</div>' +
        '<div class="ota-dialog-version-row">' +
          '<span style="color:#64748b; font-weight:600;">Server Build</span>' +
          '<strong style="color:#059669;">' + safeEsc(serverVerText) + '</strong>' +
        '</div>' +
        (serverInfo.latestRelease ? renderReleaseCardHtml(serverInfo.latestRelease, true) : '') +
        '<div class="ota-dialog-actions">' +
          '<button type="button" class="ota-dialog-btn-secondary" onclick="checkApkUpdateManual()">Fetch Live</button>' +
          '<button type="button" class="ota-dialog-btn-primary" onclick="closeOtaUpdateDialog()">Done</button>' +
        '</div>';
      return;
    }

    if (state === 'UpdateAvailable' && dialogState.availableUpdate) {
      var upd = dialogState.availableUpdate;
      if (headerTitle) headerTitle.textContent = 'Update Available • v' + (upd.remoteVersionName || '');
      var missed = Array.isArray(upd.missedReleases) ? upd.missedReleases : [];
      var missedHtml = '';
      if (missed.length > 0) {
        missedHtml = '<div style="font-size:0.68rem; font-weight:800; color:#64748b; letter-spacing:0.05em; text-transform:uppercase; margin:12px 0 6px;">PREVIOUS MISSED UPDATES</div>';
        for (var m = 0; m < missed.length; m++) {
          missedHtml += renderReleaseCardHtml(missed[m], false);
        }
      }

      body.innerHTML = '' +
        '<div class="ota-dialog-version-row">' +
          '<span style="color:#64748b; font-weight:600;">Installed ➔ New</span>' +
          '<strong style="color:#0f172a;">v' + safeEsc(dialogState.installedVersionName) + ' (' + safeEsc(dialogState.installedVersionCode) + ') ➔ <span style="color:#15803d;">v' + safeEsc(upd.remoteVersionName) + ' (' + safeEsc(upd.remoteVersionCode) + ')</span></strong>' +
        '</div>' +
        '<div style="max-height: 44vh; overflow-y: auto; padding-right: 2px;">' +
          (upd.latestRelease ? renderReleaseCardHtml(upd.latestRelease, true) : ('<div class="ota-release-card is-latest"><p style="margin:0; font-size:0.8rem;">' + safeEsc(upd.notes) + '</p></div>')) +
          missedHtml +
        '</div>' +
        '<div style="font-size:0.71rem; color:#64748b; margin-top:8px; text-align:center;">' +
          'Verified APK Archive &amp; Stale-CDN Protection Active • Keeps all your workouts &amp; login.' +
        '</div>' +
        '<div class="ota-dialog-actions">' +
          '<button type="button" class="ota-dialog-btn-secondary" onclick="checkApkUpdateManual()">Re-fetch</button>' +
          '<button type="button" class="ota-dialog-btn-primary" style="background:#15803d;" onclick="startApkDownloadAndInstall()">⬇ Download &amp; Install</button>' +
        '</div>';
      return;
    }

    if (state === 'Downloading') {
      if (headerTitle) headerTitle.textContent = 'Downloading Update';
      var pct = Math.max(0, Math.min(100, Number(dialogState.downloadPercent || 0)));
      var dlText = dialogState.totalMb > 0
        ? (dialogState.downloadedMb.toFixed(1) + ' MB / ' + dialogState.totalMb.toFixed(1) + ' MB')
        : (dialogState.downloadedMb.toFixed(1) + ' MB downloaded');

      body.innerHTML = '' +
        '<div class="ota-dialog-hero">' +
          '<div class="ota-dialog-badge-circle" style="background:#eff6ff; color:#2563eb;">' +
            '<span class="ota-spinner" style="width:24px; height:24px; border-width:3px;"></span>' +
          '</div>' +
          '<h4 style="font-size:1.05rem; font-weight:800; color:#0f172a; margin:0 0 4px;">Downloading GymPlan v' + safeEsc((dialogState.availableUpdate && dialogState.availableUpdate.remoteVersionName) || '') + '</h4>' +
          '<p style="font-size:0.76rem; color:#64748b; margin:0;">Source: ' + safeEsc(dialogState.downloadMirror || 'GitHub Mirror') + '</p>' +
        '</div>' +
        '<div style="display:flex; justify-content:space-between; font-size:0.78rem; font-weight:700; color:#0f172a; margin-bottom:6px;">' +
          '<span>' + safeEsc(dlText) + '</span>' +
          '<span>' + pct + '%</span>' +
        '</div>' +
        '<div class="ota-progress-track" style="height:10px; border-radius:999px;">' +
          '<div class="ota-progress-fill" style="width:' + pct + '%; background:#2563eb; transition:width 0.15s ease;"></div>' +
        '</div>' +
        '<p style="font-size:0.72rem; color:#64748b; margin:12px 0 0; text-align:center;">Streaming in 16 KB chunks &amp; verifying APK versionCode before install...</p>';
      return;
    }

    if (state === 'NeedsInstallPermission') {
      if (headerTitle) headerTitle.textContent = 'Install Permission Needed';
      body.innerHTML = '' +
        '<div class="ota-dialog-hero">' +
          '<div class="ota-dialog-badge-circle" style="background:#fffbeb; color:#d97706; border:1.5px solid #fde68a;">' +
            '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>' +
          '</div>' +
          '<h4 style="font-size:1.06rem; font-weight:800; color:#0f172a; margin:0 0 6px;">Allow In-App APK Updates</h4>' +
          '<p style="font-size:0.80rem; color:#475569; margin:0; line-height:1.5;">' +
            'Update APK verify ho chuki hai! Android Settings mein <strong>"Allow from this source"</strong> ON karein — wapas aate hi installation automatically start ho jayegi.' +
          '</p>' +
        '</div>' +
        '<div class="ota-dialog-actions">' +
          '<button type="button" class="ota-dialog-btn-secondary" onclick="closeOtaUpdateDialog()">Later</button>' +
          '<button type="button" class="ota-dialog-btn-primary" onclick="openInstallPermissionSettings()">Open Settings &amp; Allow</button>' +
        '</div>';
      return;
    }

    if (state === 'ReadyRestartOrInstall') {
      if (headerTitle) headerTitle.textContent = 'Ready to Install';
      body.innerHTML = '' +
        '<div class="ota-dialog-hero">' +
          '<div class="ota-dialog-badge-circle" style="background:#ecfdf5; color:#059669; border:1.5px solid #a7f3d0;">' +
            '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' +
          '</div>' +
          '<h4 style="font-size:1.06rem; font-weight:800; color:#0f172a; margin:0 0 6px;">Verified APK Ready (Code ' + safeEsc(dialogState.readyVersionCode) + ')</h4>' +
          '<p style="font-size:0.80rem; color:#475569; margin:0; line-height:1.45;">' +
            'System installer popup par <strong>Update</strong> tap karein. Agar cancel ho gaya ho toh neeche button se dubara install karein.' +
          '</p>' +
        '</div>' +
        '<div class="ota-dialog-actions">' +
          '<button type="button" class="ota-dialog-btn-secondary" onclick="closeOtaUpdateDialog()">Close</button>' +
          '<button type="button" class="ota-dialog-btn-primary" style="background:#15803d;" onclick="launchDownloadedApkInstall()">Install Now</button>' +
        '</div>';
      return;
    }

    if (state === 'JustUpdated') {
      if (headerTitle) headerTitle.textContent = 'Updated to v' + dialogState.installedVersionName;
      var jInfo = dialogState.justUpdatedInfo || {};
      var releaseCard = jInfo.latestRelease
        ? renderReleaseCardHtml(jInfo.latestRelease, true)
        : ('<div class="ota-release-card is-latest">' +
             '<div class="ota-release-header"><span class="ota-release-pill latest">WHAT\'S NEW</span><span style="font-size:0.72rem; font-weight:700;">v' + safeEsc(dialogState.installedVersionName) + '</span></div>' +
             '<ul class="ota-release-points">' +
               '<li>In-app OTA self-update system active &amp; verified</li>' +
               '<li>All your workouts, nutrition &amp; Google account preserved</li>' +
             '</ul>' +
           '</div>');

      body.innerHTML = '' +
        '<div class="ota-dialog-hero">' +
          '<div class="ota-dialog-badge-circle" style="background:#ecfdf5; color:#059669; border:1.5px solid #a7f3d0;">' +
            '<span style="font-size:1.4rem;">🎉</span>' +
          '</div>' +
          '<h4 style="font-size:1.1rem; font-weight:800; color:#0f172a; margin:0 0 4px;">Gym Plan Updated Successfully!</h4>' +
          '<p style="font-size:0.78rem; color:#64748b; margin:0;">Now running v' + safeEsc(dialogState.installedVersionName) + ' (Code ' + safeEsc(dialogState.installedVersionCode) + ')</p>' +
        '</div>' +
        releaseCard +
        '<div class="ota-dialog-actions">' +
          '<button type="button" class="ota-dialog-btn-primary" onclick="closeOtaUpdateDialog()">Continue to App</button>' +
        '</div>';
      return;
    }

    // Error state
    if (headerTitle) headerTitle.textContent = 'Update Check Notice';
    body.innerHTML = '' +
      '<div class="ota-dialog-hero">' +
        '<div class="ota-dialog-badge-circle" style="background:#fef2f2; color:#dc2626; border:1.5px solid #fecaca;">' +
          '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>' +
        '</div>' +
        '<h4 style="font-size:1.04rem; font-weight:800; color:#0f172a; margin:0 0 6px;">Could Not Complete Update</h4>' +
        '<p style="font-size:0.80rem; color:#64748b; margin:0; line-height:1.45;">' + safeEsc(dialogState.errorMessage || 'Please check your internet connection and try again.') + '</p>' +
      '</div>' +
      '<div class="ota-dialog-actions">' +
        '<button type="button" class="ota-dialog-btn-secondary" onclick="closeOtaUpdateDialog()">Close</button>' +
        '<button type="button" class="ota-dialog-btn-primary" onclick="checkApkUpdateManual()">Retry</button>' +
      '</div>';
  }

  function renderOtaUpdateCard() {
    refreshLocalBuildInfo();
    updateHeaderIndicatorDot();
    renderHomeUpdateBanner();

    if (typeof document === 'undefined') return;
    var container = document.getElementById('otaUpdatesCardContainer');
    if (!container) return;

    var isBusy = (dialogState.uiState === 'Checking' || dialogState.uiState === 'Downloading' || otaUiState.status === 'checking' || otaUiState.status === 'downloading');
    var statusBlockHtml = '';

    if (dialogState.availableUpdate) {
      var upd = dialogState.availableUpdate;
      statusBlockHtml = '' +
        '<div class="ota-update-box">' +
          '<div class="ota-update-box-top">' +
            '<span class="ota-new-tag">✨ Update Ready: v' + safeEsc(upd.remoteVersionName) + ' (Code ' + safeEsc(upd.remoteVersionCode) + ')</span>' +
          '</div>' +
          '<div class="ota-notes-card">' +
            '<p>' + safeEsc(upd.notes || 'New features, fixes and performance improvements available.') + '</p>' +
          '</div>' +
          '<button type="button" class="ota-install-btn" onclick="openOtaUpdateDialog()">' +
            '⬇ View Notes &amp; Install Update' +
          '</button>' +
        '</div>';
    } else if (dialogState.uiState === 'Checking' || otaUiState.status === 'checking') {
      statusBlockHtml = '' +
        '<div class="ota-status-pill ota-status-info">' +
          '<span class="ota-spinner"></span>' +
          '<span>Checking multi-mirror update servers...</span>' +
        '</div>';
    } else if (otaUiState.status === 'offline') {
      statusBlockHtml = '' +
        '<div class="ota-status-pill ota-status-warn">' +
          '<span>📡</span>' +
          '<span>' + safeEsc(otaUiState.message || 'Internet is OFF. Turn on Wi-Fi or mobile data to check for updates.') + '</span>' +
        '</div>';
    } else if (dialogState.uiState === 'Error' || otaUiState.status === 'error') {
      statusBlockHtml = '' +
        '<div class="ota-status-pill ota-status-error">' +
          '<span>⚠️</span>' +
          '<span>' + safeEsc(dialogState.errorMessage || otaUiState.message || 'Could not reach update servers.') + '</span>' +
        '</div>';
    } else {
      var upToDateText = dialogState.lastCheckInfo
        ? ("Up to date: v" + dialogState.installedVersionName + " (Code " + dialogState.installedVersionCode + ")")
        : ("Installed: v" + dialogState.installedVersionName + " (Code " + dialogState.installedVersionCode + ") • Tap above to check.");
      statusBlockHtml = '' +
        '<div class="ota-status-pill ' + (dialogState.lastCheckInfo ? 'ota-status-ok' : 'ota-status-neutral') + '">' +
          '<span>' + (dialogState.lastCheckInfo ? '✅' : 'ℹ️') + '</span>' +
          '<span>' + safeEsc(upToDateText) + '</span>' +
        '</div>';
    }

    container.innerHTML = '' +
      '<div class="ota-card">' +
        '<div class="ota-card-header">' +
          '<div class="ota-card-title-wrap">' +
            '<div class="ota-icon-circle">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
                '<circle cx="12" cy="12" r="10"/>' +
                '<polyline points="16 12 12 8 8 12"/>' +
                '<line x1="12" y1="16" x2="12" y2="8"/>' +
              '</svg>' +
            '</div>' +
            '<div>' +
              '<div class="ota-title">App Updates</div>' +
              '<div class="ota-subtitle">In-App OTA Self-Update Channel</div>' +
            '</div>' +
          '</div>' +
          '<span class="ota-version-pill">v' + safeEsc(dialogState.installedVersionName) + '</span>' +
        '</div>' +

        '<button type="button" class="ota-check-btn" onclick="openOtaUpdateDialog()" ' + (isBusy ? 'disabled' : '') + '>' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
            '<polyline points="23 4 23 10 17 10"/>' +
            '<polyline points="1 20 1 14 7 14"/>' +
            '<path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>' +
          '</svg>' +
          '<span>' + (isBusy ? 'Checking...' : 'Check for Updates') + '</span>' +
        '</button>' +

        statusBlockHtml +
      '</div>';
  }

  function runMultiMirrorCheck(isSilent) {
    refreshLocalBuildInfo();
    dialogState.silentStartupPending = !!isSilent;
    if (!isSilent) {
      dialogState.uiState = 'Checking';
      renderOtaUpdateDialog();
    }
    renderOtaUpdateCard();

    if (isNativeAndroidApkOta()) {
      try {
        global.Android.checkForApkUpdate();
      } catch (e) {
        if (!isSilent) {
          dialogState.uiState = 'Error';
          dialogState.errorMessage = 'Unable to start native APK update check.';
          renderOtaUpdateDialog();
        }
      }
      return;
    }

    // Browser / PWA multi-mirror uncached fallback check
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      otaUiState.status = 'offline';
      otaUiState.message = 'Internet is OFF. Turn on internet to check for updates.';
      if (!isSilent) {
        dialogState.uiState = 'Error';
        dialogState.errorMessage = otaUiState.message;
        renderOtaUpdateDialog();
      }
      renderOtaUpdateCard();
      return;
    }

    var mirrors = OTA_CONFIG.versionMirrors;
    var bestManifest = null;
    var bestSource = '';
    var bestCode = -1;

    function tryMirror(idx) {
      if (idx >= mirrors.length) {
        if (!bestManifest) {
          if (!isSilent) {
            dialogState.uiState = 'Error';
            dialogState.errorMessage = 'Could not reach update mirrors.';
            renderOtaUpdateDialog();
          }
          renderOtaUpdateCard();
          return;
        }
        finalizeWebCheck(bestManifest, bestSource);
        return;
      }

      var baseUrl = mirrors[idx];
      var sep = baseUrl.indexOf('?') !== -1 ? '&' : '?';
      var headers = { 'Cache-Control': 'no-cache, no-store, max-age=0' };
      if (baseUrl.indexOf('api.github.com') !== -1) {
        headers.Accept = 'application/vnd.github.raw+json';
      }

      fetch(baseUrl + sep + 'cb=' + Date.now(), { cache: 'no-store', headers: headers })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (manifest) {
          if (manifest && Number(manifest.versionCode || 0) > 0) {
            var code = Number(manifest.versionCode);
            if (code > bestCode) {
              bestCode = code;
              bestManifest = manifest;
              bestSource = baseUrl.indexOf('api.github.com') !== -1 ? 'GitHub Contents API' : 'Mirror';
            }
            if (code > dialogState.installedVersionCode) {
              finalizeWebCheck(manifest, bestSource);
              return;
            }
          }
          tryMirror(idx + 1);
        })
        .catch(function () {
          tryMirror(idx + 1);
        });
    }

    function finalizeWebCheck(manifest, sourceName) {
      var remoteCode = Number(manifest.versionCode || 0);
      var installedCode = dialogState.installedVersionCode;
      var releases = Array.isArray(manifest.releases) ? manifest.releases.slice() : [];
      var missed = releases.filter(function (r) {
        var c = Number(r && r.versionCode || 0);
        return c > installedCode && c <= remoteCode;
      }).sort(function (a, b) {
        return Number(b.versionCode || 0) - Number(a.versionCode || 0);
      });

      var res = {
        status: remoteCode > installedCode ? 'update_available' : 'up_to_date',
        installedVersionCode: installedCode,
        installedVersionName: dialogState.installedVersionName,
        remoteVersionCode: remoteCode,
        remoteVersionName: manifest.versionName || dialogState.installedVersionName,
        apkUrl: manifest.apkUrl || '',
        notes: manifest.notes || '',
        updatedAt: manifest.updatedAt || '',
        sourceName: sourceName,
        checkedAtIso: new Date().toISOString(),
        latestRelease: missed.length > 0 ? missed[0] : (releases[0] || null),
        missedReleases: missed.length > 1 ? missed.slice(1) : []
      };
      global.onApkOtaCheckResult(res);
    }

    tryMirror(0);
  }

  // Public interactive triggers
  global.openOtaUpdateDialog = function () {
    refreshLocalBuildInfo();
    if (dialogState.availableUpdate) {
      dialogState.uiState = 'UpdateAvailable';
      renderOtaUpdateDialog();
    } else if (dialogState.uiState === 'Downloading' || dialogState.uiState === 'NeedsInstallPermission' || dialogState.uiState === 'ReadyRestartOrInstall') {
      renderOtaUpdateDialog();
    } else {
      runMultiMirrorCheck(false);
    }
  };

  global.closeOtaUpdateDialog = function () {
    dialogState.uiState = 'Hidden';
    renderOtaUpdateDialog();
  };

  global.checkApkUpdateManual = function () {
    runMultiMirrorCheck(false);
  };

  global.startApkDownloadAndInstall = function () {
    var upd = dialogState.availableUpdate;
    if (!upd) return;

    if (!isNativeAndroidApkOta()) {
      if (upd.apkUrl && typeof global.open === 'function') {
        global.open(upd.apkUrl, '_blank');
      }
      return;
    }

    dialogState.uiState = 'Downloading';
    dialogState.downloadPercent = 0;
    dialogState.downloadedMb = 0;
    dialogState.totalMb = 0;
    dialogState.downloadMirror = 'Connecting...';
    renderOtaUpdateDialog();

    try {
      global.Android.downloadAndInstallApkUpdate(
        Number(upd.remoteVersionCode || 0),
        String(upd.apkUrl || ''),
        String(upd.remoteVersionName || '')
      );
    } catch (e) {
      dialogState.uiState = 'Error';
      dialogState.errorMessage = 'Unable to start APK download.';
      renderOtaUpdateDialog();
    }
  };

  global.openInstallPermissionSettings = function () {
    if (typeof global.Android !== 'undefined' && typeof global.Android.openInstallPermissionSettings === 'function') {
      global.Android.openInstallPermissionSettings();
    }
  };

  global.launchDownloadedApkInstall = function () {
    if (typeof global.Android !== 'undefined' && typeof global.Android.launchDownloadedApkInstall === 'function') {
      global.Android.launchDownloadedApkInstall();
    }
  };

  // Native APK OTA callbacks
  global.onApkOtaCheckResult = function (rawJson) {
    try {
      var res = (typeof rawJson === 'string') ? JSON.parse(rawJson) : rawJson;
      if (!res) return;
      var wasSilent = dialogState.silentStartupPending;
      dialogState.silentStartupPending = false;

      dialogState.checkedAtIso = res.checkedAtIso || new Date().toISOString();
      dialogState.checkedSource = res.sourceName || 'GitHub';
      dialogState.lastCheckInfo = res;

      if (res.status === 'update_available') {
        dialogState.availableUpdate = res;
        otaUiState.status = 'apk_required';
        otaUiState.remoteVersion = res.remoteVersionName;
        otaUiState.notes = res.notes;
        if (!wasSilent || dialogState.uiState !== 'Hidden') {
          dialogState.uiState = 'UpdateAvailable';
          renderOtaUpdateDialog();
        }
      } else if (res.status === 'up_to_date') {
        dialogState.availableUpdate = null;
        otaUiState.status = 'up_to_date';
        if (!wasSilent || dialogState.uiState !== 'Hidden') {
          dialogState.uiState = 'UpToDate';
          renderOtaUpdateDialog();
        }
      } else if (res.status === 'offline') {
        otaUiState.status = 'offline';
        otaUiState.message = res.message || 'Internet is OFF.';
        if (!wasSilent || dialogState.uiState !== 'Hidden') {
          dialogState.uiState = 'Error';
          dialogState.errorMessage = otaUiState.message;
          renderOtaUpdateDialog();
        }
      } else {
        otaUiState.status = 'error';
        otaUiState.message = res.message || 'Update check failed.';
        if (!wasSilent || dialogState.uiState !== 'Hidden') {
          dialogState.uiState = 'Error';
          dialogState.errorMessage = otaUiState.message;
          renderOtaUpdateDialog();
        }
      }

      updateHeaderIndicatorDot();
      renderOtaUpdateCard();
    } catch (e) {}
  };

  global.onApkOtaDownloadProgress = function (pct, dlMb, totMb, mirrorLabel) {
    dialogState.uiState = 'Downloading';
    dialogState.downloadPercent = Number(pct || 0);
    dialogState.downloadedMb = Number(dlMb || 0);
    dialogState.totalMb = Number(totMb || 0);
    dialogState.downloadMirror = String(mirrorLabel || 'Mirror');
    renderOtaUpdateDialog();
  };

  global.onApkOtaNeedsPermission = function (verName, verCode) {
    dialogState.uiState = 'NeedsInstallPermission';
    dialogState.readyVersionName = String(verName || '');
    dialogState.readyVersionCode = Number(verCode || 0);
    renderOtaUpdateDialog();
  };

  global.onApkOtaReadyToInstall = function (verName, verCode) {
    dialogState.uiState = 'ReadyRestartOrInstall';
    dialogState.readyVersionName = String(verName || '');
    dialogState.readyVersionCode = Number(verCode || 0);
    renderOtaUpdateDialog();
  };

  global.onApkOtaDownloadError = function (msg) {
    dialogState.uiState = 'Error';
    dialogState.errorMessage = String(msg || 'Download failed safely. Try again.');
    renderOtaUpdateDialog();
    renderOtaUpdateCard();
  };

  // Legacy Web-OTA compatibility bindings
  global.triggerOtaUpdateCheck = function () {
    global.openOtaUpdateDialog();
  };

  global.installLiveOtaUpdate = function () {
    if (dialogState.availableUpdate) {
      global.startApkDownloadAndInstall();
      return;
    }
    if (isNativeAndroidOta() && typeof global.Android.downloadAndApplyOtaUpdate === 'function') {
      otaUiState.status = 'downloading';
      renderOtaUpdateCard();
      try { global.Android.downloadAndApplyOtaUpdate(); } catch (e) {}
    } else if (typeof global.location !== 'undefined' && global.location.reload) {
      global.location.reload(true);
    }
  };

  global.openOtaReleasePage = function () {
    var url = otaUiState.releaseUrl || OTA_CONFIG.releasesUrl;
    if (typeof global.Android !== 'undefined' && typeof global.Android.openExternalUrl === 'function') {
      global.Android.openExternalUrl(url);
    } else if (typeof global.open === 'function') {
      global.open(url, '_blank');
    }
  };

  global.onOtaCheckResult = function (rawJson) {
    try {
      var res = (typeof rawJson === 'string') ? JSON.parse(rawJson) : rawJson;
      if (!res) return;
      otaUiState.status = res.status || 'error';
      otaUiState.remoteVersion = res.remoteVersion || otaUiState.currentVersion;
      otaUiState.notes = res.notes || '';
      renderOtaUpdateCard();
    } catch (e) {}
  };

  global.onOtaProgress = function (current, total, fileName) {
    otaUiState.status = 'downloading';
    otaUiState.progressCurrent = Number(current || 0);
    otaUiState.progressTotal = Number(total || 1);
    otaUiState.progressFile = String(fileName || '');
    renderOtaUpdateCard();
  };

  global.onOtaApplied = function (newVersion) {
    otaUiState.status = 'applied';
    otaUiState.remoteVersion = String(newVersion || otaUiState.remoteVersion);
    otaUiState.currentVersion = otaUiState.remoteVersion;
    renderOtaUpdateCard();
  };

  global.onOtaError = function (msg) {
    otaUiState.status = 'error';
    otaUiState.message = String(msg || 'Update failed.');
    renderOtaUpdateCard();
  };

  global.renderOtaUpdateCard = renderOtaUpdateCard;

  function initOtaOnStartup() {
    refreshLocalBuildInfo();
    renderOtaUpdateCard();

    // Check JustUpdated state once on app launch
    if (typeof global.Android !== 'undefined' && typeof global.Android.getApkOtaStartupInfo === 'function') {
      try {
        var startup = JSON.parse(global.Android.getApkOtaStartupInfo());
        if (startup && startup.justUpdated) {
          if (typeof global.Android.acknowledgeJustUpdated === 'function') {
            global.Android.acknowledgeJustUpdated();
          }
          dialogState.justUpdatedInfo = startup;
          dialogState.uiState = 'JustUpdated';
          setTimeout(function () {
            renderOtaUpdateDialog();
          }, 900);
          return;
        }
      } catch (e) {}
    }

    // Silent background check on startup (illuminates header dot + banner if update available)
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    setTimeout(function () {
      runMultiMirrorCheck(true);
    }, 2200);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initOtaOnStartup);
    } else {
      initOtaOnStartup();
    }
  }
})(typeof window !== 'undefined' ? window : this);
