// ============================================================
// MY GYM PLAN — GOOGLE FIREBASE CLOUD SYNC & ATHLETE AUTH
// Automatic Cross-Device Backup, Multi-Phone Sync & Athlete ID
// 100% Offline-First (Local changes cached & synced when online)
// ============================================================

(function (global) {
  'use strict';

  var FIREBASE_CONFIG = {
    apiKey: 'AIzaSyCFcS72VEpqeH6rEkaKTLPLy15wXNTPukU',
    authDomain: 'codebytushu-gym.firebaseapp.com',
    projectId: 'codebytushu-gym',
    storageBucket: 'codebytushu-gym.firebasestorage.app',
    messagingSenderId: '102145180610',
    appId: '1:102145180610:web:a8776dd00e895fd3e48c5b',
    measurementId: 'G-YBYL59NHHG'
  };

  var STORAGE_USER_KEY = 'tushu_cloud_user_v1';
  var STORAGE_LAST_SYNC_KEY = 'tushu_cloud_last_synced_v1';
  var STORAGE_GOOGLE_ACCOUNTS_KEY = 'tushu_google_accounts_v2';

  // No hardcoded emails — accounts are populated dynamically per user device
  var DEFAULT_GOOGLE_ACCOUNTS = [];

  function getGoogleAccounts() {
    try {
      if (typeof localStorage === 'undefined') return [];
      var raw = localStorage.getItem(STORAGE_GOOGLE_ACCOUNTS_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function addGoogleAccount(name, email) {
    if (!email || !email.trim()) return null;
    var list = getGoogleAccounts().slice();
    var cleanEmail = email.trim().toLowerCase();
    var cleanName = (name && name.trim()) ? name.trim() : cleanEmail.split('@')[0];

    var existingIdx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].email && list[i].email.toLowerCase() === cleanEmail) {
        existingIdx = i;
        break;
      }
    }
    var accountObj = {
      name: cleanName,
      email: cleanEmail,
      avatarColor: existingIdx >= 0 ? list[existingIdx].avatarColor : '#0284c7',
      initial: cleanName.charAt(0).toUpperCase()
    };
    if (existingIdx >= 0) {
      list[existingIdx] = accountObj;
    } else {
      list.push(accountObj);
    }
    try {
      localStorage.setItem(STORAGE_GOOGLE_ACCOUNTS_KEY, JSON.stringify(list));
    } catch (e) {}
    return accountObj;
  }

  function isDeviceOnline() {
    try {
      if (typeof global.Android !== 'undefined' && typeof global.Android.isInternetConnected === 'function') {
        return !!global.Android.isInternetConnected();
      }
    } catch (e) {}
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  }

  function signInWithGoogleAuthResult(authData) {
    if (!authData || !authData.email) {
      return Promise.reject(new Error('Invalid Google account data'));
    }
    var cleanEmail = String(authData.email).trim();
    var cleanName = (authData.displayName && String(authData.displayName).trim())
      ? String(authData.displayName).trim()
      : cleanEmail.split('@')[0];
    var uid = authData.uid || ('goog_' + btoa(cleanEmail).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24));
    var hasToken = !!(authData.idToken && String(authData.idToken).trim());

    var user = {
      uid: uid,
      email: cleanEmail,
      displayName: cleanName,
      photoUrl: authData.photoUrl || '',
      provider: 'google.com',
      idToken: hasToken ? String(authData.idToken) : '',
      refreshToken: authData.refreshToken || '',
      expiresAt: hasToken ? (Math.floor(Date.now() / 1000) + Number(authData.expiresIn || 3500)) : 0,
      isLocalPickerOnly: !!authData.isLocalPickerOnly || !hasToken,
      avatarColor: authData.avatarColor || '#0284c7',
      syncedAt: new Date().toISOString()
    };

    addGoogleAccount(cleanName, cleanEmail);
    saveStoredUser(user);

    if (typeof localStorage !== 'undefined') {
      var curName = localStorage.getItem('tushu_gym_user_name_v1');
      if (!curName || curName === 'Athlete') {
        localStorage.setItem('tushu_gym_user_name_v1', cleanName);
      }
    }

    if (hasToken) {
      syncCloudData(true);
    } else {
      syncState.syncStatus = 'needs_auth';
      renderCloudAccountWidget();
    }
    return Promise.resolve(user);
  }

  function signInWithGoogleAccount(account) {
    return signInWithGoogleAuthResult({
      email: account && account.email,
      displayName: account && (account.name || account.displayName),
      avatarColor: account && account.avatarColor,
      idToken: account && account.idToken,
      refreshToken: account && account.refreshToken,
      uid: account && account.uid,
      isLocalPickerOnly: !(account && account.idToken)
    });
  }

  var syncState = {
    isSyncing: false,
    lastSyncTime: null,
    syncStatus: 'idle', // idle | syncing | success | error | offline
    lastError: ''
  };

  function safeEscape(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Session Management
  function getStoredUser() {
    try {
      if (typeof localStorage === 'undefined') return null;
      var raw = localStorage.getItem(STORAGE_USER_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function saveStoredUser(user) {
    try {
      if (typeof localStorage === 'undefined') return;
      if (!user) {
        localStorage.removeItem(STORAGE_USER_KEY);
      } else {
        localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
      }
      updateAuthUIState();
    } catch (e) {}
  }

  function getValidIdToken() {
    var user = getStoredUser();
    if (!user || !user.idToken) return Promise.resolve(null);

    // Refresh if expiring within 5 minutes
    var nowSec = Math.floor(Date.now() / 1000);
    if (user.expiresAt && user.expiresAt - nowSec > 300) {
      return Promise.resolve(user.idToken);
    }

    if (!user.refreshToken) return Promise.resolve(user.idToken);

    // Refresh via Google Secure Token API
    var url = 'https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(user.refreshToken)
    })
      .then(function (res) {
        if (!res.ok) throw new Error('Token refresh failed');
        return res.json();
      })
      .then(function (data) {
        user.idToken = data.id_token;
        user.refreshToken = data.refresh_token;
        user.expiresAt = Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
        saveStoredUser(user);
        return user.idToken;
      })
      .catch(function () {
        return user.idToken; // fallback to existing
      });
  }

  // Firebase Auth Endpoints
  function signInWithEmail(email, password) {
    if (!email || !password) {
      return Promise.reject(new Error('Please enter both email and password.'));
    }
    var url = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim(),
        password: password,
        returnSecureToken: true
      })
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) {
            var msg = (data.error && data.error.message) ? data.error.message : 'Login failed';
            if (msg.indexOf('EMAIL_NOT_FOUND') !== -1 || msg.indexOf('INVALID_LOGIN_CREDENTIALS') !== -1 || msg.indexOf('INVALID_PASSWORD') !== -1) {
              msg = 'Invalid email or password. Please verify your credentials.';
            } else if (msg.indexOf('OPERATION_NOT_ALLOWED') !== -1) {
              msg = 'Email login is currently disabled in Firebase Console. Please enable Email/Password provider.';
            }
            throw new Error(msg);
          }
          return data;
        });
      })
      .then(function (data) {
        var user = {
          uid: data.localId,
          email: data.email,
          displayName: data.displayName || data.email.split('@')[0],
          idToken: data.idToken,
          refreshToken: data.refreshToken,
          expiresAt: Math.floor(Date.now() / 1000) + Number(data.expiresIn || 3600)
        };
        saveStoredUser(user);
        // Automatically sync and restore data on login
        syncCloudData(true);
        return user;
      });
  }

  function signUpWithEmail(email, password, displayName) {
    if (!email || !password) {
      return Promise.reject(new Error('Please enter both email and password.'));
    }
    if (password.length < 6) {
      return Promise.reject(new Error('Password must be at least 6 characters.'));
    }
    var name = (displayName && displayName.trim()) ? displayName.trim() : email.split('@')[0];
    var url = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim(),
        password: password,
        returnSecureToken: true
      })
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) {
            var msg = (data.error && data.error.message) ? data.error.message : 'Sign up failed';
            if (msg.indexOf('EMAIL_EXISTS') !== -1) {
              msg = 'An account with this email already exists. Please sign in instead.';
            } else if (msg.indexOf('OPERATION_NOT_ALLOWED') !== -1) {
              msg = 'Email registration is currently disabled in Firebase Console. Please enable Email/Password provider.';
            }
            throw new Error(msg);
          }
          return data;
        });
      })
      .then(function (data) {
        var user = {
          uid: data.localId,
          email: data.email,
          displayName: name,
          idToken: data.idToken,
          refreshToken: data.refreshToken,
          expiresAt: Math.floor(Date.now() / 1000) + Number(data.expiresIn || 3600)
        };
        saveStoredUser(user);
        // Immediately backup existing workouts/habits to new cloud account
        syncCloudData(false);
        return user;
      });
  }

  function sendPasswordReset(email) {
    if (!email || !email.trim()) {
      return Promise.reject(new Error('Please enter your account email.'));
    }
    var url = 'https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email: email.trim()
      })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error((data.error && data.error.message) ? data.error.message : 'Unable to send reset email.');
        }
        return true;
      });
    });
  }

  function signOutAthlete(silent) {
    saveStoredUser(null);
    syncState.isSyncing = false;
    syncState.syncStatus = 'idle';
    syncState.lastError = '';
    try {
      if (typeof global.Android !== 'undefined' && typeof global.Android.signOutGoogle === 'function') {
        global.Android.signOutGoogle();
      }
    } catch (e) {}
    updateAuthUIState();
    var modal = typeof document !== 'undefined' ? document.getElementById('cloudAuthModal') : null;
    if (modal && modal.classList.contains('open')) {
      renderAuthModalContent('signin');
    }
    if (!silent && typeof global.showAppToast === 'function') {
      global.showAppToast('☁️ Signed out of Cloud Sync. Local offline data preserved.');
    }
  }

  // Firestore Data Synchronization
  function getFirestoreDocUrl(uid) {
    return 'https://firestore.googleapis.com/v1/projects/' +
      encodeURIComponent(FIREBASE_CONFIG.projectId) +
      '/databases/(default)/documents/users/' +
      encodeURIComponent(uid) +
      '?key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
  }

  function collectLocalDataBundle() {
    function get(k, fallback) {
      try {
        var v = localStorage.getItem(k);
        return v ? JSON.parse(v) : fallback;
      } catch (e) {
        return fallback;
      }
    }

    return {
      history: get('tushu_gym_history_v2', {}),
      habits: get('tushu_gym_habits_v1', {}),
      meals: get('tushu_gym_meals_v1', []),
      roomFitness: get('tushu_room_fitness_v1', {}),
      proState: get('tushu_gym_pro_state_v1', null),
      plan: get('tushu_gym_plan_v2', null),
      roadmap: get('tushu_gym_roadmap_v1', null),
      userName: localStorage.getItem('tushu_gym_user_name_v1') || 'Athlete',
      updatedAt: new Date().toISOString()
    };
  }

  function mergeCloudDataIntoLocal(cloudBundle) {
    if (!cloudBundle || typeof cloudBundle !== 'object') return false;

    var changesMade = false;

    // 1. Merge Workout History (Supports both Dictionary by Date and Array formats)
    if (cloudBundle.history) {
      var localHist = null;
      try {
        var raw = localStorage.getItem('tushu_gym_history_v2');
        if (raw) localHist = JSON.parse(raw);
      } catch (e) {}

      if (Array.isArray(cloudBundle.history)) {
        if (!Array.isArray(localHist)) localHist = [];
        var existingMap = {};
        localHist.forEach(function (h) {
          var key = h.id || (h.date + '_' + (h.exercise || ''));
          existingMap[key] = true;
        });

        cloudBundle.history.forEach(function (ch) {
          var key = ch.id || (ch.date + '_' + (ch.exercise || ''));
          if (!existingMap[key]) {
            localHist.push(ch);
            existingMap[key] = true;
            changesMade = true;
          }
        });
        localStorage.setItem('tushu_gym_history_v2', JSON.stringify(localHist));
      } else if (typeof cloudBundle.history === 'object') {
        if (!localHist || typeof localHist !== 'object' || Array.isArray(localHist)) localHist = {};
        Object.keys(cloudBundle.history).forEach(function (dateKey) {
          if (!localHist[dateKey]) {
            localHist[dateKey] = cloudBundle.history[dateKey];
            changesMade = true;
          } else if (Array.isArray(cloudBundle.history[dateKey]) && Array.isArray(localHist[dateKey])) {
            var localSets = localHist[dateKey];
            var cloudSets = cloudBundle.history[dateKey];
            var existingSetKeys = {};
            localSets.forEach(function (s) {
              var sKey = (s.exercise || '') + '_' + (s.setIndex !== undefined ? s.setIndex : '') + '_' + (s.weight || '');
              existingSetKeys[sKey] = true;
            });
            cloudSets.forEach(function (cs) {
              var csKey = (cs.exercise || '') + '_' + (cs.setIndex !== undefined ? cs.setIndex : '') + '_' + (cs.weight || '');
              if (!existingSetKeys[csKey]) {
                localSets.push(cs);
                changesMade = true;
              }
            });
          }
        });
        localStorage.setItem('tushu_gym_history_v2', JSON.stringify(localHist));
      }
    }

    // 2. Merge Habits Tracker
    if (cloudBundle.habits && typeof cloudBundle.habits === 'object') {
      var localHabits = {};
      try {
        var hRaw = localStorage.getItem('tushu_gym_habits_v1');
        if (hRaw) localHabits = JSON.parse(hRaw);
      } catch (e) {}
      Object.keys(cloudBundle.habits).forEach(function (k) {
        if (!localHabits[k]) {
          localHabits[k] = cloudBundle.habits[k];
          changesMade = true;
        }
      });
      localStorage.setItem('tushu_gym_habits_v1', JSON.stringify(localHabits));
    }

    // 3. Merge Meals
    if (cloudBundle.meals) {
      var localMeals = null;
      try {
        var mRaw = localStorage.getItem('tushu_gym_meals_v1');
        if (mRaw) localMeals = JSON.parse(mRaw);
      } catch (e) {}

      if (Array.isArray(cloudBundle.meals)) {
        if (!localMeals || !Array.isArray(localMeals)) {
          localStorage.setItem('tushu_gym_meals_v1', JSON.stringify(cloudBundle.meals));
          changesMade = true;
        }
      } else if (typeof cloudBundle.meals === 'object') {
        if (!localMeals || typeof localMeals !== 'object') localMeals = {};
        Object.keys(cloudBundle.meals).forEach(function (k) {
          if (!localMeals[k]) {
            localMeals[k] = cloudBundle.meals[k];
            changesMade = true;
          }
        });
        localStorage.setItem('tushu_gym_meals_v1', JSON.stringify(localMeals));
      }
    }

    // 4. Merge Room Fitness
    if (cloudBundle.roomFitness && typeof cloudBundle.roomFitness === 'object') {
      var localRoom = {};
      try {
        var rRaw = localStorage.getItem('tushu_room_fitness_v1');
        if (rRaw) localRoom = JSON.parse(rRaw);
      } catch (e) {}
      Object.keys(cloudBundle.roomFitness).forEach(function (rk) {
        if (!localRoom[rk]) {
          localRoom[rk] = cloudBundle.roomFitness[rk];
          changesMade = true;
        }
      });
      localStorage.setItem('tushu_room_fitness_v1', JSON.stringify(localRoom));
    }

    // 5. Restore Roadmap Profile
    if (cloudBundle.roadmap && typeof cloudBundle.roadmap === 'object') {
      if (!localStorage.getItem('tushu_gym_roadmap_v1')) {
        localStorage.setItem('tushu_gym_roadmap_v1', JSON.stringify(cloudBundle.roadmap));
        changesMade = true;
      }
    }

    // 6. Restore Pro State (If cloud account has Pro unlocked, unlock on this device too!)
    if (cloudBundle.proState && cloudBundle.proState.checkout && cloudBundle.proState.checkout.unlocked) {
      if (typeof global.restoreProBackupSnapshot === 'function') {
        global.restoreProBackupSnapshot(cloudBundle.proState);
        changesMade = true;
      }
    }

    // 7. Restore Plan if empty locally
    if (cloudBundle.plan && (!localStorage.getItem('tushu_gym_plan_v2') || localStorage.getItem('tushu_gym_plan_v2') === '{}')) {
      localStorage.setItem('tushu_gym_plan_v2', JSON.stringify(cloudBundle.plan));
      changesMade = true;
    }

    // 8. Restore User Name if unset locally
    if (cloudBundle.userName && (!localStorage.getItem('tushu_gym_user_name_v1') || localStorage.getItem('tushu_gym_user_name_v1') === 'Athlete')) {
      localStorage.setItem('tushu_gym_user_name_v1', cloudBundle.userName);
      changesMade = true;
    }

    // Trigger complete live app refresh
    if (changesMade) {
      if (typeof global.reloadAppDataFromStorage === 'function') global.reloadAppDataFromStorage();
      if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
      if (typeof global.renderProHomeBanner === 'function') global.renderProHomeBanner();
      if (typeof global.renderHabitsTracker === 'function') global.renderHabitsTracker();
      if (typeof global.renderRoomFitnessView === 'function') global.renderRoomFitnessView();
      if (typeof global.renderWorkoutView === 'function') global.renderWorkoutView();
      if (typeof global.renderHomeStats === 'function') global.renderHomeStats();
      if (typeof global.renderWeeklyBars === 'function') global.renderWeeklyBars();
      if (typeof global.renderMeals === 'function') global.renderMeals();
    }
    return changesMade;
  }

  function syncCloudData(pullFirst) {
    var user = getStoredUser();
    if (!user || !user.uid) return Promise.resolve(false);

    if (!isDeviceOnline()) {
      syncState.isSyncing = false;
      syncState.syncStatus = 'offline';
      renderCloudAccountWidget();
      return Promise.resolve(false);
    }

    if (!user.idToken) {
      syncState.isSyncing = false;
      syncState.syncStatus = 'needs_auth';
      renderCloudAccountWidget();
      return Promise.resolve(false);
    }

    syncState.isSyncing = true;
    syncState.syncStatus = 'syncing';
    renderCloudAccountWidget();

    return getValidIdToken().then(function (token) {
      if (!token) throw new Error('Google Cloud session expired. Please sign in with Google again.');
      var docUrl = getFirestoreDocUrl(user.uid);

      if (pullFirst) {
        // Step A: Fetch existing cloud document
        return fetch(docUrl, {
          headers: { 'Authorization': 'Bearer ' + token }
        })
          .then(function (res) {
            if (res.status === 404) return null; // No cloud doc yet
            if (!res.ok) throw new Error('Cloud fetch error: ' + res.status);
            return res.json();
          })
          .then(function (doc) {
            if (doc && doc.fields && doc.fields.dataBundleJson) {
              try {
                var cloudBundle = JSON.parse(doc.fields.dataBundleJson.stringValue);
                mergeCloudDataIntoLocal(cloudBundle);
              } catch (e) {}
            }
            // Step B: Push combined local state back to cloud
            return pushLocalToFirestore(docUrl, token, user);
          });
      } else {
        return pushLocalToFirestore(docUrl, token, user);
      }
    })
      .then(function () {
        syncState.isSyncing = false;
        syncState.syncStatus = 'success';
        syncState.lastSyncTime = new Date();
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_LAST_SYNC_KEY, syncState.lastSyncTime.toISOString());
        }
        renderCloudAccountWidget();
        return true;
      })
      .catch(function (err) {
        syncState.isSyncing = false;
        syncState.syncStatus = 'error';
        syncState.lastError = err.message || 'Sync failed';
        renderCloudAccountWidget();
        return false;
      });
  }

  function pushLocalToFirestore(docUrl, token, user) {
    var localBundle = collectLocalDataBundle();
    var payload = {
      fields: {
        uid: { stringValue: user.uid },
        email: { stringValue: user.email || '' },
        displayName: { stringValue: user.displayName || '' },
        syncedAt: { stringValue: new Date().toISOString() },
        dataBundleJson: { stringValue: JSON.stringify(localBundle) }
      }
    };

    return fetch(docUrl, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token
      },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error('Cloud push failed: ' + res.status);
      return res.json();
    });
  }

  // Debounced Auto-Sync Hook (called whenever user logs a workout or habit)
  var autoSyncDebounceTimer = null;
  function triggerAutoSync() {
    var user = getStoredUser();
    if (!user || !user.uid) return;
    if (autoSyncDebounceTimer) clearTimeout(autoSyncDebounceTimer);
    autoSyncDebounceTimer = setTimeout(function () {
      syncCloudData(false);
    }, 2500);
  }

  // UI Components & Modal Rendering
  function updateAuthUIState() {
    renderCloudAccountWidget();
    renderPersonalDashCloudCard();
  }

  function renderCloudAccountWidget() {
    if (typeof document === 'undefined') return;
    var container = document.getElementById('homeCloudSyncSlot');
    if (!container) return;

    var user = getStoredUser();
    if (!user) {
      container.innerHTML = '' +
        '<div class="cloud-promo-card" style="background:#ffffff; border:1px solid rgba(0,0,0,0.08); border-radius:14px; padding:12px 14px; margin-bottom:14px; display:flex; align-items:center; justify-content:space-between; gap:10px; box-shadow:0 2px 10px rgba(0,0,0,0.03);">' +
          '<div style="display:flex; align-items:center; gap:10px;">' +
            '<div style="width:36px; height:36px; border-radius:10px; background:#f1f5f9; display:flex; align-items:center; justify-content:center; flex-shrink:0;">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>' +
              '</svg>' +
            '</div>' +
            '<div>' +
              '<div style="font-size:0.82rem; font-weight:700; color:#0f172a;">Cloud Backup &amp; Sync</div>' +
              '<div style="font-size:0.72rem; color:#64748b;">Save your 10-day history &amp; workouts online</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" style="font-size:0.75rem; padding:7px 12px; border-radius:8px; font-weight:700; flex-shrink:0; background:#0f172a; color:#ffffff;" onclick="CloudSync.openAuthModal()">Sign In</button>' +
        '</div>';
      return;
    }

    var statusText = 'Synced';
    var statusColor = '#10b981';
    if (syncState.syncStatus === 'syncing') {
      statusText = 'Syncing...';
      statusColor = '#3b82f6';
    } else if (syncState.syncStatus === 'offline') {
      statusText = 'No Internet';
      statusColor = '#f59e0b';
    } else if (syncState.syncStatus === 'needs_auth' || !user.idToken) {
      statusText = 'Verify Sync';
      statusColor = '#f59e0b';
    } else if (syncState.syncStatus === 'error') {
      statusText = 'Tap Sync';
      statusColor = '#ef4444';
    }

    container.innerHTML = '' +
      '<div class="cloud-status-bar" style="background:#ffffff; border:1px solid rgba(0,0,0,0.08); border-radius:14px; padding:10px 14px; margin-bottom:14px; display:flex; align-items:center; justify-content:space-between; gap:10px; box-shadow:0 2px 8px rgba(0,0,0,0.02);">' +
        '<div style="display:flex; align-items:center; gap:8px; overflow:hidden;">' +
          '<span style="width:8px; height:8px; border-radius:50%; background:' + statusColor + '; flex-shrink:0;"></span>' +
          '<div style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' +
            '<span style="font-size:0.78rem; font-weight:700; color:#0f172a;">' + safeEscape(user.displayName || user.email) + '</span>' +
            '<span style="font-size:0.70rem; color:#64748b; margin-left:6px;">(' + statusText + ')</span>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex; gap:6px; flex-shrink:0;">' +
          '<button type="button" class="btn-chip" style="font-size:0.72rem; padding:5px 9px;" onclick="CloudSync.handleHomeSyncClick()" ' + (syncState.isSyncing ? 'disabled' : '') + '>Sync 🔄</button>' +
          '<button type="button" class="btn-chip" style="font-size:0.72rem; padding:5px 9px;" onclick="CloudSync.openAuthModal()">Account</button>' +
        '</div>' +
      '</div>';
  }

  function renderPersonalDashCloudCard() {
    if (typeof document === 'undefined') return;
    var slot = document.getElementById('dashCloudAccountSlot');
    if (!slot) return;

    var user = getStoredUser();
    if (!user) {
      slot.innerHTML = '' +
        '<div class="dash-option-row" onclick="CloudSync.openAuthModal();" style="border-left: 2.5px solid #0f172a; margin-top:8px;">' +
          '<div class="dash-option-icon" style="background: #0f172a; color: #ffffff;">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>' +
            '</svg>' +
          '</div>' +
          '<div class="dash-option-content">' +
            '<div class="dash-option-title">Google Cloud Account &amp; Sync</div>' +
            '<div class="dash-option-desc">Sign in with Google or Email to backup your workouts &amp; habits permanently</div>' +
          '</div>' +
          '<span style="font-size:0.70rem; font-weight:700; color:#0f172a; background:#f1f5f9; padding:4px 8px; border-radius:6px;">Connect</span>' +
        '</div>';
    } else {
      slot.innerHTML = '' +
        '<div class="dash-option-row" onclick="CloudSync.openAuthModal();" style="border-left: 2.5px solid #10b981; margin-top:8px;">' +
          '<div class="dash-option-icon" style="background: #10b981; color: #ffffff;">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<polyline points="20 6 9 17 4 12"/>' +
            '</svg>' +
          '</div>' +
          '<div class="dash-option-content">' +
            '<div class="dash-option-title">Cloud Account Active (' + safeEscape(user.email) + ')</div>' +
            '<div class="dash-option-desc">Continuous automatic cloud backup linked to your athlete account</div>' +
          '</div>' +
          '<span style="font-size:0.70rem; font-weight:700; color:#10b981; background:#ecfdf5; padding:4px 8px; border-radius:6px;">Active</span>' +
        '</div>';
    }
  }

  // Open Modal UI
  function openAuthModal() {
    var modal = document.getElementById('cloudAuthModal');
    if (!modal) return;
    renderAuthModalContent('signin');
    modal.classList.add('open');
    modal.classList.add('active');
  }

  function closeAuthModal() {
    var modal = document.getElementById('cloudAuthModal');
    if (modal) {
      modal.classList.remove('open');
      modal.classList.remove('active');
    }
  }

  function renderAuthModalContent(mode) {
    var body = document.getElementById('cloudAuthModalBody');
    if (!body) return;

    var user = getStoredUser();
    if (user) {
      var lastSyncStr = syncState.lastSyncTime
        ? syncState.lastSyncTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : (localStorage.getItem(STORAGE_LAST_SYNC_KEY) ? new Date(localStorage.getItem(STORAGE_LAST_SYNC_KEY)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not synced yet');
      var hasCloudToken = !!user.idToken;

      body.innerHTML = '' +
        '<div style="text-align:center; padding:10px 0 16px;">' +
          '<div style="width:54px; height:54px; border-radius:50%; background:#0f172a; color:#ffffff; display:flex; align-items:center; justify-content:center; margin:0 auto 12px; font-size:1.3rem; font-weight:800;">' +
            safeEscape((user.displayName || user.email || 'A')[0].toUpperCase()) +
          '</div>' +
          '<h4 style="font-size:1.05rem; font-weight:800; color:#0f172a; margin-bottom:2px;">' + safeEscape(user.displayName || 'Athlete') + '</h4>' +
          '<div style="font-size:0.80rem; color:#64748b;">' + safeEscape(user.email) + '</div>' +
          '<div style="display:inline-flex; align-items:center; gap:6px; background:' + (hasCloudToken ? '#ecfdf5; color:#065f46;' : '#fffbeb; color:#92400e;') + ' font-size:0.72rem; font-weight:700; padding:4px 10px; border-radius:20px; margin-top:10px;">' +
            '<span style="width:6px; height:6px; background:' + (hasCloudToken ? '#10b981' : '#f59e0b') + '; border-radius:50%;"></span>' +
            (hasCloudToken ? ('Cloud Backup Active • Last synced: ' + safeEscape(lastSyncStr)) : 'Google Cloud Verification Needed for Sync') +
          '</div>' +
        '</div>' +
        '<div id="cloudAuthAlert" style="margin-bottom:10px; font-size:0.78rem;"></div>' +
        '<div style="display:flex; flex-direction:column; gap:10px; margin-top:6px;">' +
          (hasCloudToken
            ? '<button type="button" class="btn-primary-dark" style="width:100%; padding:12px; font-weight:700; border-radius:12px;" onclick="CloudSync.handleManualSync()">' +
                (syncState.isSyncing ? 'Syncing...' : '🔄 Sync &amp; Backup Now') +
              '</button>'
            : '<button type="button" class="btn-google-sign-in" style="border-radius:12px; padding:12px; background:#0f172a; color:#ffffff; border-color:#0f172a;" onclick="CloudSync.closeAuthModal(); if(typeof startRealGoogleSignIn===\'function\'){startRealGoogleSignIn();}">' +
                '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.27v3.15C3.25 21.31 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.27C.46 8.2 0 10.04 0 12s.46 3.8 1.27 5.42l4.01-3.15z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.27 6.58l4.01 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/></svg>' +
                '<span style="color:#ffffff;">Verify with Google to Enable Sync</span>' +
              '</button>') +
          '<button type="button" class="btn btn-secondary" style="width:100%; padding:11px; font-weight:600; border-radius:12px; background:#f1f5f9; color:#0f172a;" onclick="CloudSync.signOut()">' +
            'Sign Out of Cloud Account' +
          '</button>' +
        '</div>';
      return;
    }

    body.innerHTML = '' +
      '<div style="padding:8px 2px 12px; text-align:center;">' +
        '<div style="width:54px; height:54px; border-radius:50%; background:#f8fafc; border:1px solid #e2e8f0; display:flex; align-items:center; justify-content:center; margin:0 auto 12px;">' +
          '<svg viewBox="0 0 24 24" width="26" height="26">' +
            '<path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z"/>' +
            '<path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.27v3.15C3.25 21.31 7.31 24 12 24z"/>' +
            '<path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.27C.46 8.2 0 10.04 0 12s.46 3.8 1.27 5.42l4.01-3.15z"/>' +
            '<path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.27 6.58l4.01 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>' +
          '</svg>' +
        '</div>' +
        '<h4 style="font-size:1.1rem; font-weight:800; color:#0f172a; margin-bottom:6px;">Sign in with Google</h4>' +
        '<p style="font-size:0.80rem; color:#64748b; line-height:1.45; margin:0 0 16px;">' +
          'Apne Google account ko connect karein taaki aapka workout, nutrition, habits aur Pro status hamesha cloud mein backup rahe.' +
        '</p>' +
        '<div id="cloudAuthAlert" style="margin-bottom:10px; font-size:0.78rem;"></div>' +
        '<button type="button" class="btn-google-sign-in" style="border-radius:14px; padding:14px 18px; background:#0f172a; color:#ffffff; border-color:#0f172a; box-shadow:0 6px 18px rgba(15,23,42,0.18);" onclick="CloudSync.closeAuthModal(); if(typeof startRealGoogleSignIn===\'function\'){startRealGoogleSignIn();}">' +
          '<svg viewBox="0 0 24 24" width="20" height="20">' +
            '<path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z"/>' +
            '<path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.27v3.15C3.25 21.31 7.31 24 12 24z"/>' +
            '<path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.27C.46 8.2 0 10.04 0 12s.46 3.8 1.27 5.42l4.01-3.15z"/>' +
            '<path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.27 6.58l4.01 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>' +
          '</svg>' +
          '<span style="color:#ffffff;">Continue with Google</span>' +
        '</button>' +
        '<div style="margin-top:14px; font-size:0.72rem; color:#64748b; line-height:1.4;">' +
          '🌐 Internet connection required for Google Authentication &amp; Cloud Sync.' +
        '</div>' +
      '</div>';
  }

  // Handlers for Form Submission
  function showModalAlert(msg, isError) {
    var el = document.getElementById('cloudAuthAlert');
    if (!el) return;
    el.innerHTML = '<div style="padding:8px 12px; border-radius:8px; background:' + (isError ? '#fef2f2; color:#b91c1c; border:1px solid #fecaca;' : '#f0fdf4; color:#15803d; border:1px solid #bbf7d0;') + '">' + safeEscape(msg) + '</div>';
  }

  function handleEmailSignIn() {
    var emailEl = document.getElementById('cloudAuthEmail');
    var passEl = document.getElementById('cloudAuthPass');
    var email = emailEl ? emailEl.value.trim() : '';
    var pass = passEl ? passEl.value : '';

    if (!email || !pass) {
      showModalAlert('Please enter your email and password.', true);
      return;
    }

    showModalAlert('Signing in & fetching your workouts...', false);
    signInWithEmail(email, pass)
      .then(function (user) {
        showModalAlert('Welcome back, ' + user.displayName + '! Synced successfully.', false);
        setTimeout(function () {
          closeAuthModal();
          if (typeof global.showAppToast === 'function') {
            global.showAppToast('☁️ Welcome back! Your database has been restored from the cloud.');
          }
        }, 1200);
      })
      .catch(function (err) {
        showModalAlert(err.message, true);
      });
  }

  function handleEmailSignUp() {
    var emailEl = document.getElementById('cloudAuthEmail');
    var passEl = document.getElementById('cloudAuthPass');
    var nameEl = document.getElementById('cloudAuthName');
    var email = emailEl ? emailEl.value.trim() : '';
    var pass = passEl ? passEl.value : '';
    var name = nameEl ? nameEl.value.trim() : '';

    if (!email || !pass) {
      showModalAlert('Please enter an email and password.', true);
      return;
    }
    if (pass.length < 6) {
      showModalAlert('Password must be at least 6 characters long.', true);
      return;
    }

    showModalAlert('Creating your athlete account...', false);
    signUpWithEmail(email, pass, name)
      .then(function (user) {
        showModalAlert('Account created! Backed up your workouts to cloud.', false);
        setTimeout(function () {
          closeAuthModal();
          if (typeof global.showAppToast === 'function') {
            global.showAppToast('☁️ Cloud account created! All your data is safely backed up.');
          }
        }, 1200);
      })
      .catch(function (err) {
        showModalAlert(err.message, true);
      });
  }

  function handleSendReset() {
    var emailEl = document.getElementById('cloudAuthEmail');
    var email = emailEl ? emailEl.value.trim() : '';
    if (!email) {
      showModalAlert('Please enter your registered email.', true);
      return;
    }
    showModalAlert('Sending password reset email...', false);
    sendPasswordReset(email)
      .then(function () {
        showModalAlert('Reset link sent to ' + email + '. Check your inbox.', false);
      })
      .catch(function (err) {
        showModalAlert(err.message, true);
      });
  }

  function handleHomeSyncClick() {
    var user = getStoredUser();
    if (!user || !user.idToken) {
      if (typeof global.startRealGoogleSignIn === 'function') {
        global.startRealGoogleSignIn();
      } else {
        openAuthModal();
      }
      return;
    }
    if (!isDeviceOnline()) {
      syncState.syncStatus = 'offline';
      renderCloudAccountWidget();
      if (typeof global.showAppToast === 'function') {
        global.showAppToast('📡 Internet is OFF. Turn on Wi-Fi or Mobile Data to sync.');
      }
      return;
    }
    syncCloudData(true).then(function (ok) {
      if (ok && typeof global.showAppToast === 'function') {
        global.showAppToast('☁️ Cloud Sync Complete! All data is up to date.');
      } else if (!ok && typeof global.showAppToast === 'function') {
        global.showAppToast('⚠️ ' + (syncState.lastError || 'Sync could not finish. Please try again.'));
      }
    });
  }

  function handleManualSync() {
    var user = getStoredUser();
    if (!user || !user.idToken) {
      closeAuthModal();
      if (typeof global.startRealGoogleSignIn === 'function') {
        global.startRealGoogleSignIn();
      }
      return;
    }
    if (!isDeviceOnline()) {
      showModalAlert('Internet is OFF. Please turn on Mobile Data or Wi-Fi to sync.', true);
      return;
    }
    syncState.isSyncing = true;
    renderAuthModalContent('user');
    syncCloudData(true).then(function (ok) {
      renderAuthModalContent('user');
      if (ok && typeof global.showAppToast === 'function') {
        global.showAppToast('☁️ Cloud Sync Complete! All data is up to date.');
      } else if (!ok) {
        showModalAlert(syncState.lastError || 'Could not sync right now. Try re-signing in with Google.', true);
      }
    });
  }

  // Initialization
  function initCloudSync() {
    updateAuthUIState();
    // If logged in and online, sync silently on startup
    var user = getStoredUser();
    if (user && typeof navigator !== 'undefined' && navigator.onLine !== false) {
      setTimeout(function () {
        syncCloudData(true);
      }, 3500);
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initCloudSync);
    } else {
      initCloudSync();
    }
  }

  // Global Export
  global.CloudSync = {
    config: FIREBASE_CONFIG,
    isOnline: isDeviceOnline,
    signInWithEmail: signInWithEmail,
    signUpWithEmail: signUpWithEmail,
    sendPasswordReset: sendPasswordReset,
    signOut: signOutAthlete,
    getStoredUser: getStoredUser,
    getValidIdToken: getValidIdToken,
    getGoogleAccounts: getGoogleAccounts,
    addGoogleAccount: addGoogleAccount,
    signInWithGoogleAccount: signInWithGoogleAccount,
    signInWithGoogleAuthResult: signInWithGoogleAuthResult,
    syncNow: syncCloudData,
    triggerAutoSync: triggerAutoSync,
    openAuthModal: openAuthModal,
    closeAuthModal: closeAuthModal,
    renderAuthModalContent: renderAuthModalContent,
    handleEmailSignIn: handleEmailSignIn,
    handleEmailSignUp: handleEmailSignUp,
    handleSendReset: handleSendReset,
    handleHomeSyncClick: handleHomeSyncClick,
    handleManualSync: handleManualSync
  };

})(typeof window !== 'undefined' ? window : globalThis);
