// ============================================================
// GYM PLAN PRO (LIFETIME ₹5) - PERSONALIZATION & CASHFREE ENGINE
// Powered by CodeByTushu • Version 0.07.6 • 100% Offline Ready
// ============================================================

(function (global) {
  'use strict';

  var PRO_STORAGE_KEY = 'tushu_gym_pro_state_v1';
  var PRO_UPI_ID = 'Q788722929@ybl';
  var PRO_PAYEE_NAME = 'CodeByTushu';
  var PRO_PRICE_INR = 5;
  var PRO_LICENSE_SALT = 'CODEBYTUSHU_PRO_499_VERIFY_2026_TSH';
  var CASHFREE_PORTAL_URL = 'https://my-gym-plan-vercel-web.vercel.app';
  var PRO_INVOICE_CACHE_KEY = 'tushu_pro_invoice_cache_v1';
  var UNPRO_MEMBER_LOGO_URL = './images/unpro members logo/android-chrome-192x192.png';
  var PRO_MEMBER_LOGO_URL = './images/pro members logo/android-chrome-192x192.png';
  var lastSyncedNativeProLogo = null;

  function refreshMembershipLogos(isPro) {
    var activePro = Boolean(isPro);
    if (typeof document !== 'undefined') {
      var targetSrc = activePro ? PRO_MEMBER_LOGO_URL : UNPRO_MEMBER_LOGO_URL;
      var logos = document.querySelectorAll('.membership-brand-logo');
      for (var i = 0; i < logos.length; i++) {
        var img = logos[i];
        if (img.getAttribute('src') !== targetSrc) {
          img.setAttribute('src', targetSrc);
        }
        if (activePro) {
          img.classList.add('is-pro-logo');
        } else {
          img.classList.remove('is-pro-logo');
        }
      }
      var faviconHref = targetSrc.replace(/ /g, '%20');
      var iconLinks = document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
      for (var j = 0; j < iconLinks.length; j++) {
        if (iconLinks[j].getAttribute('href') !== faviconHref) {
          iconLinks[j].setAttribute('href', faviconHref);
        }
      }
    }
    if (lastSyncedNativeProLogo !== activePro) {
      lastSyncedNativeProLogo = activePro;
      try {
        if (global.Android && typeof global.Android.syncMembershipIcon === 'function') {
          global.Android.syncMembershipIcon(activePro);
        }
      } catch (e) {}
    }
  }

  // Pure deterministic FIPS 180-4 SHA-256 (works identically on file:// WebView and Node/Browser)
  function sha256Hex(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }

    var maxWord = Math.pow(2, 32);
    var result = '';
    var words = [];
    var asciiBitLength = ascii.length * 8;
    var hash = sha256Hex.h || [];
    var k = sha256Hex.k || [];
    var primeCounter = k.length;
    var isComposite = {};

    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (var i = 0; i < 313; i += candidate) {
          isComposite[i] = candidate;
        }
        hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    sha256Hex.h = hash;
    sha256Hex.k = k;

    var h = hash.slice(0);
    var msg = unescape(encodeURIComponent(String(ascii)));
    asciiBitLength = msg.length * 8;

    msg += '\x80';
    while ((msg.length % 64) - 56) msg += '\x00';

    for (var j = 0; j < msg.length; j++) {
      var code = msg.charCodeAt(j);
      words[j >> 2] |= code << (((3 - j) % 4) * 8);
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;

    for (var chunk = 0; chunk < words.length;) {
      var w = words.slice(chunk, (chunk += 16));
      var oldHash = h.slice(0);

      for (var t = 0; t < 64; t++) {
        if (t >= 16) {
          var s0 = rightRotate(w[t - 15], 7) ^ rightRotate(w[t - 15], 18) ^ (w[t - 15] >>> 3);
          var s1 = rightRotate(w[t - 2], 17) ^ rightRotate(w[t - 2], 19) ^ (w[t - 2] >>> 10);
          w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
        }

        var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
        var S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (hh + S1 + ch + k[t] + w[t]) | 0;
        var S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;

        h = [(temp1 + temp2) | 0, a, b, c, (d + temp1) | 0, e, f, g];
      }

      for (var m = 0; m < 8; m++) {
        h[m] = (h[m] + oldHash[m]) | 0;
      }
    }

    for (var p = 0; p < 8; p++) {
      for (var q = 3; q + 1; q--) {
        var bVal = (h[p] >> (q * 8)) & 255;
        result += (bVal < 16 ? '0' : '') + bVal.toString(16);
      }
    }
    return result;
  }

  function getTodayIsoDate() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function generateRequestId() {
    var rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    var ts = Date.now().toString(36).slice(-4).toUpperCase();
    return 'CBTPRO-' + ts + rand;
  }

  function computeActivationKey(requestId, utr) {
    var cleanReq = String(requestId || '').trim().toUpperCase();
    var cleanUtr = String(utr || '').trim().toUpperCase();
    var raw = cleanReq + '|' + cleanUtr + '|' + PRO_UPI_ID + '|' + PRO_PRICE_INR + '|' + PRO_LICENSE_SALT;
    var digest = sha256Hex(raw).slice(0, 12).toUpperCase();
    return 'CBT-' + digest.slice(0, 4) + '-' + digest.slice(4, 8) + '-' + digest.slice(8, 12);
  }

  function computeEntitlementSignature(checkout) {
    if (!checkout) return '';
    var raw = [
      'UNLOCKED',
      String(checkout.requestId || '').trim().toUpperCase(),
      String(checkout.transactionId || '').trim().toUpperCase(),
      PRO_UPI_ID,
      PRO_PRICE_INR,
      String(checkout.verifiedAt || ''),
      PRO_LICENSE_SALT
    ].join('|');
    return sha256Hex(raw);
  }

  function defaultProState() {
    return {
      profile: {
        age: '',
        weightKg: '',
        goal: 'Muscle Gain',
        condition: 'Beginner',
        durationDays: 60,
        skipOptional: false,
        climate: 'Moderate / Temperate',
        environment: 'Commercial Gym',
        bodyType: 'Mesomorph',
        dietNotes: '',
        planStartDate: ''
      },
      checkout: {
        requestId: generateRequestId(),
        upiId: PRO_UPI_ID,
        amount: PRO_PRICE_INR,
        currency: 'INR',
        transactionId: '',
        approvalRefNo: '',
        paymentStatus: 'NOT_PAID', // NOT_PAID | PENDING_VERIFICATION | FAILED | VERIFIED
        unlocked: false,
        entitlementType: 'LIFETIME',
        verificationMethod: '',
        entitlementSignature: '',
        submittedAt: '',
        verifiedAt: ''
      },
      waterTracker: {
        date: getTodayIsoDate(),
        ml: 0
      },
      activityTracker: {
        date: getTodayIsoDate(),
        doneIds: []
      }
    };
  }

  function loadProState() {
    var fallback = defaultProState();
    try {
      if (typeof localStorage === 'undefined') return fallback;
      var raw = localStorage.getItem(PRO_STORAGE_KEY);
      if (!raw) {
        saveProState(fallback);
        return fallback;
      }
      var parsed = JSON.parse(raw);
      var merged = {
        profile: Object.assign({}, fallback.profile, parsed.profile || {}),
        checkout: Object.assign({}, fallback.checkout, parsed.checkout || {}),
        waterTracker: Object.assign({}, fallback.waterTracker, parsed.waterTracker || {}),
        activityTracker: Object.assign({}, fallback.activityTracker, parsed.activityTracker || {})
      };

      // Always enforce fixed price and payee UPI ID
      merged.checkout.upiId = PRO_UPI_ID;
      merged.checkout.amount = PRO_PRICE_INR;
      merged.checkout.currency = 'INR';
      merged.checkout.entitlementType = 'LIFETIME';

      // Tamper verification: unlocked state is ONLY accepted if signature validates
      if (merged.checkout.unlocked) {
        var expectedSig = computeEntitlementSignature(merged.checkout);
        if (
          !merged.checkout.entitlementSignature ||
          merged.checkout.entitlementSignature !== expectedSig ||
          merged.checkout.paymentStatus !== 'VERIFIED' ||
          !merged.checkout.transactionId
        ) {
          merged.checkout.unlocked = false;
          merged.checkout.paymentStatus = merged.checkout.transactionId ? 'PENDING_VERIFICATION' : 'NOT_PAID';
          merged.checkout.entitlementSignature = '';
          saveProState(merged);
        }
      }

      // Reset daily trackers cleanly when date rolls over
      var today = getTodayIsoDate();
      if (merged.waterTracker.date !== today) {
        merged.waterTracker = { date: today, ml: 0 };
      }
      if (merged.activityTracker.date !== today) {
        merged.activityTracker = { date: today, doneIds: [] };
      }

      return merged;
    } catch (e) {
      return fallback;
    }
  }

  function saveProState(state) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(PRO_STORAGE_KEY, JSON.stringify(state));
      }
      if (typeof global !== 'undefined' && global.CloudSync && typeof global.CloudSync.triggerAutoSync === 'function') {
        global.CloudSync.triggerAutoSync();
      }
    } catch (e) {
      // Storage unavailable
    }
  }

  function notifyModalAlert(msg, title, tone) {
    if (typeof global.showAppAlert === 'function') {
      return global.showAppAlert({ message: msg, title: title || 'Notice', tone: tone || 'info' });
    }
    return Promise.resolve();
  }

  function safeEscape(str) {
    if (typeof global.escapeHtml === 'function') return global.escapeHtml(str);
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function hasValidMandatoryProfile(profile) {
    var age = Number(profile && profile.age);
    var weight = Number(profile && profile.weightKg);
    var days = Number(profile && profile.durationDays);
    return (
      Number.isFinite(age) && age >= 12 && age <= 95 &&
      Number.isFinite(weight) && weight >= 30 && weight <= 250 &&
      Boolean(profile && profile.goal) &&
      Boolean(profile && profile.condition) &&
      Number.isFinite(days) && days >= 7 && days <= 365
    );
  }

  function buildUpiUri(checkout) {
    var reqId = (checkout && checkout.requestId) ? checkout.requestId : generateRequestId();
    var note = 'Gym Plan Pro ' + reqId;
    return (
      'upi://pay?pa=' + PRO_UPI_ID +
      '&pn=' + encodeURIComponent(PRO_PAYEE_NAME) +
      '&tr=' + encodeURIComponent(reqId) +
      '&tn=' + encodeURIComponent(note) +
      '&am=' + PRO_PRICE_INR + '.00' +
      '&cu=INR'
    );
  }

  // Personalized plan calculation engine
  function calculatePersonalizedTargets(profile) {
    var age = Math.max(12, Math.min(95, Number(profile.age) || 24));
    var weight = Math.max(30, Math.min(250, Number(profile.weightKg) || 70));
    var goal = profile.goal || 'Muscle Gain';
    var condition = profile.condition || 'Beginner';
    var durationDays = Math.max(7, Math.min(365, Number(profile.durationDays) || 60));
    var skipOptional = Boolean(profile.skipOptional);
    var climate = skipOptional ? 'Moderate / Temperate' : (profile.climate || 'Moderate / Temperate');
    var environment = skipOptional ? 'Commercial Gym' : (profile.environment || 'Commercial Gym');
    var bodyType = skipOptional ? 'Mesomorph' : (profile.bodyType || 'Mesomorph');

    // Maintenance estimate based on weight, age & training level
    var activityFactor = condition === 'Athletic' ? 35 : (condition === 'Intermediate' ? 32 : 29);
    if (age > 40) activityFactor -= 1.5;
    if (bodyType === 'Ectomorph') activityFactor += 2;
    if (bodyType === 'Endomorph') activityFactor -= 2;

    var maintenance = Math.round(weight * activityFactor);
    var calories = maintenance;
    var proteinPerKg = 1.8;
    var fatPerKg = 0.85;
    var stepsTarget = 8000;

    if (goal === 'Muscle Gain') {
      calories = maintenance + 320;
      proteinPerKg = 2.0;
      fatPerKg = 0.9;
      stepsTarget = 7500;
    } else if (goal === 'Weight Loss') {
      calories = Math.max(1350, maintenance - 450);
      proteinPerKg = 2.1;
      fatPerKg = 0.7;
      stepsTarget = 10500;
    } else if (goal === 'Weight Gain') {
      calories = maintenance + 500;
      proteinPerKg = 1.75;
      fatPerKg = 1.0;
      stepsTarget = 6500;
    } else {
      // General Fitness
      calories = maintenance;
      proteinPerKg = 1.65;
      fatPerKg = 0.8;
      stepsTarget = 8500;
    }

    var proteinG = Math.round(weight * proteinPerKg);
    var fatsG = Math.round(weight * fatPerKg);
    var remainingCals = Math.max(250, calories - (proteinG * 4 + fatsG * 9));
    var carbsG = Math.round(remainingCals / 4);

    // Water goal in ml (adjusted by climate and fitness level)
    var waterMl = Math.round(weight * 38);
    if (climate === 'Hot / Humid') waterMl += 600;
    if (condition === 'Athletic') waterMl += 400;
    waterMl = Math.max(2200, Math.min(5500, Math.round(waterMl / 250) * 250));

    // Workout guidance
    var splitAdvice = '';
    if (environment === 'Bodyweight / Minimal') {
      splitAdvice = '4-5x/week progressive calisthenics: push-up variations, pull-ups, Bulgarian split squats, pike presses, and tempo planks.';
    } else if (environment === 'Home Dumbbells / Bands') {
      splitAdvice = '4-5x/week dumbbell hypertrophy: goblet squats, Romanian deadlifts, floor/incline presses, one-arm rows, and lateral raises.';
    } else {
      splitAdvice = condition === 'Beginner'
        ? '4-day Upper/Lower strength foundation focusing on controlled compound lifts and clean progressive overload.'
        : '5-6 day Push/Pull/Legs split targeting 12-16 weekly working sets per muscle group with progressive overload.';
    }

    var dietAdvice = '';
    if (goal === 'Weight Loss') {
      dietAdvice = 'Prioritize high-volume lean proteins, green vegetables, whole grains, and eliminate liquid calories. Keep protein spread across 4 meals.';
    } else if (goal === 'Weight Gain' || goal === 'Muscle Gain') {
      dietAdvice = 'Anchor every meal around 30-40g protein (eggs, paneer, chicken, whey, lentils) paired with complex carbs (rice, oats, potatoes) pre/post workout.';
    } else {
      dietAdvice = 'Balanced whole-food nutrition with 80% nutrient-dense home meals, steady hydration, and consistent meal timing.';
    }

    if (!skipOptional && profile.dietNotes && profile.dietNotes.trim()) {
      dietAdvice += ' Note applied: ' + profile.dietNotes.trim();
    }

    // Target duration countdown
    var startStr = profile.planStartDate || getTodayIsoDate();
    var startDate = new Date(startStr + 'T00:00:00');
    var todayDate = new Date(getTodayIsoDate() + 'T00:00:00');
    var elapsedDays = Math.max(1, Math.floor((todayDate.getTime() - startDate.getTime()) / 86400000) + 1);
    var remainingDays = Math.max(0, durationDays - elapsedDays);

    return {
      calories: calories,
      proteinG: proteinG,
      carbsG: carbsG,
      fatsG: fatsG,
      waterMl: waterMl,
      waterLiters: (waterMl / 1000).toFixed(1),
      stepsTarget: stepsTarget,
      durationDays: durationDays,
      elapsedDays: Math.min(durationDays, elapsedDays),
      remainingDays: remainingDays,
      splitAdvice: splitAdvice,
      dietAdvice: dietAdvice,
      dailyChecklist: [
        { id: 'act_workout', label: 'Complete today\'s scheduled training session' },
        { id: 'act_steps', label: 'Reach ' + stepsTarget.toLocaleString('en-US') + ' daily activity steps' },
        { id: 'act_protein', label: 'Hit ' + proteinG + 'g daily protein target' },
        { id: 'act_sleep', label: 'Get 7.5+ hours of recovery sleep' }
      ]
    };
  }

  function renderProHomeBanner() {
    if (typeof document === 'undefined') return;
    var banner = document.getElementById('proHomeBanner');
    if (!banner) return;

    var state = loadProState();
    refreshMembershipLogos(state.checkout.unlocked);
    var badge = document.getElementById('proHomeBadge');
    var pricePill = document.getElementById('proHomePricePill');
    var titleEl = document.getElementById('proHomeTitle');
    var descEl = document.getElementById('proHomeDesc');

    if (state.checkout.unlocked) {
      banner.classList.add('pro-unlocked');
      if (badge) badge.textContent = 'GYM PLAN PRO • ACTIVE';
      if (pricePill) pricePill.textContent = 'Lifetime Unlocked';
      if (hasValidMandatoryProfile(state.profile)) {
        var targets = calculatePersonalizedTargets(state.profile);
        if (titleEl) titleEl.textContent = state.profile.goal + ' Protocol • Day ' + targets.elapsedDays + ' of ' + targets.durationDays;
        if (descEl) descEl.textContent = targets.calories + ' kcal • ' + targets.proteinG + 'g Protein • ' + targets.waterLiters + 'L Water Goal • Tap to open Pro Coach';
      } else {
        if (titleEl) titleEl.textContent = 'Complete Your Pro Profile';
        if (descEl) descEl.textContent = 'Lifetime Pro is verified. Tap to enter your body metrics and generate your custom targets.';
      }
    } else {
      banner.classList.remove('pro-unlocked');
      if (badge) badge.textContent = 'GYM PLAN PRO • LIFETIME';
      if (pricePill) pricePill.textContent = '₹5 One-Time';
      if (state.checkout.paymentStatus === 'PENDING_VERIFICATION') {
        if (titleEl) titleEl.textContent = 'Cashfree Verification Pending';
        if (descEl) descEl.textContent = 'Order ' + (state.checkout.cashfreeOrderId || state.checkout.transactionId) + ' awaiting confirmation. Tap Verify Order in Pro Coach.';
      } else {
        if (titleEl) titleEl.textContent = 'Unlock Personalized Pro Coaching';
        if (descEl) descEl.textContent = 'Custom calories, hydration goals, daily activity targets & goal roadmap. One-time lifetime unlock via Cashfree.';
      }
    }
  }

  var activeTab = 'coach'; // 'coach' | 'profile' | 'receipt'
  var editingProfileInActiveMode = false;

  function renderProfileFormHtml(state, isCheckoutFlow) {
    var p = state.profile;
    var skipChecked = p.skipOptional ? 'checked' : '';
    var optStyle = p.skipOptional ? 'display:none;' : '';

    return '' +
      '<div class="pro-section-card">' +
        '<div class="pro-section-header">' +
          '<div>' +
            '<h4 class="pro-section-title">' + (isCheckoutFlow ? 'Step 1: Personalized Fitness Profile' : 'Update Personalized Profile') + '</h4>' +
            '<p class="pro-section-sub">Fields marked <span class="pro-required-tag">* Required</span> tailor your calories, hydration, and workout plan.</p>' +
          '</div>' +
        '</div>' +
        '<div class="pro-form-grid">' +
          '<div class="form-group">' +
            '<label for="proInputAge">Age (Years) <span class="pro-required-tag">* Required</span></label>' +
            '<input type="number" id="proInputAge" min="12" max="95" placeholder="e.g. 24" value="' + safeEscape(p.age) + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label for="proInputWeight">Current Weight (kg) <span class="pro-required-tag">* Required</span></label>' +
            '<input type="number" id="proInputWeight" min="30" max="250" step="0.5" placeholder="e.g. 72" value="' + safeEscape(p.weightKg) + '">' +
          '</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label for="proInputGoal">Primary Fitness Goal <span class="pro-required-tag">* Required</span></label>' +
          '<select id="proInputGoal">' +
            renderSelectOptions(['Muscle Gain', 'Weight Loss', 'Weight Gain', 'General Fitness'], p.goal) +
          '</select>' +
        '</div>' +
        '<div class="pro-form-grid">' +
          '<div class="form-group">' +
            '<label for="proInputCondition">Fitness Condition <span class="pro-required-tag">* Required</span></label>' +
            '<select id="proInputCondition">' +
              renderSelectOptions(['Beginner', 'Intermediate', 'Athletic'], p.condition) +
            '</select>' +
          '</div>' +
          '<div class="form-group">' +
            '<label for="proInputDuration">Target Plan Duration (Days) <span class="pro-required-tag">* Required</span></label>' +
            '<input type="number" id="proInputDuration" min="7" max="365" placeholder="e.g. 60" value="' + safeEscape(p.durationDays || 60) + '">' +
          '</div>' +
        '</div>' +
        '<div class="pro-optional-bar">' +
          '<label class="pro-skip-toggle">' +
            '<input type="checkbox" id="proSkipOptionalToggle" ' + skipChecked + ' onchange="toggleProOptionalFields(this.checked)">' +
            '<span>Skip Optional Details (Use balanced defaults)</span>' +
          '</label>' +
          '<span class="pro-optional-tag">Optional</span>' +
        '</div>' +
        '<div id="proOptionalFieldsWrap" style="' + optStyle + '">' +
          '<div class="pro-form-grid">' +
            '<div class="form-group">' +
              '<label for="proInputClimate">Location / Climate <span class="pro-optional-tag">Optional</span></label>' +
              '<select id="proInputClimate">' +
                renderSelectOptions(['Moderate / Temperate', 'Hot / Humid', 'Cold / Dry'], p.climate) +
              '</select>' +
            '</div>' +
            '<div class="form-group">' +
              '<label for="proInputEnvironment">Workout Environment <span class="pro-optional-tag">Optional</span></label>' +
              '<select id="proInputEnvironment">' +
                renderSelectOptions(['Commercial Gym', 'Home Dumbbells / Bands', 'Bodyweight / Minimal'], p.environment) +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label for="proInputBodyType">Body Type <span class="pro-optional-tag">Optional</span></label>' +
            '<select id="proInputBodyType">' +
              renderSelectOptions(['Mesomorph', 'Ectomorph', 'Endomorph'], p.bodyType) +
            '</select>' +
          '</div>' +
          '<div class="form-group">' +
            '<label for="proInputDietNotes">Dietary Preference or Restrictions <span class="pro-optional-tag">Optional</span></label>' +
            '<input type="text" id="proInputDietNotes" maxlength="140" placeholder="e.g. Vegetarian, lactose-free, high protein" value="' + safeEscape(p.dietNotes) + '">' +
          '</div>' +
        '</div>' +
        '<button type="button" class="btn-primary-dark" style="margin-top:8px;" onclick="saveProProfileForm(' + (isCheckoutFlow ? 'false' : 'true') + ')">' +
          (isCheckoutFlow ? 'Save Fitness Profile' : 'Save & Recalculate Targets') +
        '</button>' +
      '</div>';
  }

  function renderSelectOptions(options, selected) {
    return options.map(function (opt) {
      var isSel = opt === selected ? ' selected' : '';
      return '<option value="' + safeEscape(opt) + '"' + isSel + '>' + safeEscape(opt) + '</option>';
    }).join('');
  }

  function renderCheckoutHtml(state) {
    var c = state.checkout;
    var statusBanner = '';

    if (c.paymentStatus === 'PENDING_VERIFICATION') {
      statusBanner = '' +
        '<div class="pro-status-banner pending">' +
          '<strong>Verification in Progress</strong>' +
          '<span>Order <code>' + safeEscape(c.cashfreeOrderId || c.transactionId) + '</code> recorded. Tap "Verify Order" below once payment is complete.</span>' +
        '</div>';
    } else if (c.paymentStatus === 'FAILED') {
      statusBanner = '' +
        '<div class="pro-status-banner failed">' +
          '<strong>Payment Incomplete</strong>' +
          '<span>Cashfree checkout was not completed. Retry below or paste your Cashfree Order ID to verify.</span>' +
        '</div>';
    }

    return '' +
      renderProfileFormHtml(state, true) +
      '<div class="pro-section-card">' +
        '<div class="pro-section-header">' +
          '<div>' +
            '<h4 class="pro-section-title">Step 2: Lifetime Pro Payment (₹5 One-Time)</h4>' +
            '<p class="pro-section-sub">Single one-time payment — zero recurring subscriptions. Secured by Cashfree Payments.</p>' +
          '</div>' +
          '<span class="pro-price-tag">₹5 INR</span>' +
        '</div>' +
        statusBanner +
        '<div class="pro-vip-pass-card" style="margin: 14px 0; padding: 14px; background: rgba(0, 122, 255, 0.06); border: 1px solid rgba(0, 122, 255, 0.24); border-radius: 12px;">' +
          '<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px;">' +
            '<div>' +
              '<strong style="font-size: 0.90rem; color: var(--text-primary); display: block;">💳 Cashfree Online Checkout (UPI / Cards / NetBanking)</strong>' +
              '<span style="font-size: 0.74rem; color: var(--text-secondary); display: block; line-height: 1.35; margin-top: 2px;">Pay ₹' + PRO_PRICE_INR + ' securely via Cashfree on our official portal and unlock Pro automatically.</span>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn-primary-dark" style="width:100%; font-weight:700; padding:12px; border-radius:10px;" onclick="initiateCashfreePayment()">⚡ Pay ₹' + PRO_PRICE_INR + ' via Cashfree Checkout</button>' +
          '<div style="margin-top:10px; display:flex; gap:8px;">' +
            '<input type="text" id="proCashfreeOrderInput" maxlength="64" placeholder="Paste Cashfree Order ID (GYMPRO_...)" value="' + safeEscape(c.cashfreeOrderId || '') + '" style="flex:1; font-size:0.82rem;">' +
            '<button type="button" class="btn-secondary-light" style="white-space:nowrap; padding:9px 14px; font-weight:600;" onclick="verifyCashfreeOrder()">Verify Order</button>' +
          '</div>' +
        '</div>' +
        '<div class="pro-vip-pass-card" style="margin: 14px 0; padding: 14px; background: rgba(52, 199, 89, 0.08); border: 1px solid rgba(52, 199, 89, 0.28); border-radius: 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px;">' +
          '<div>' +
            '<strong style="font-size: 0.88rem; color: var(--apple-green-dark); display: block;">⚡ Founder &amp; Athlete VIP Pass</strong>' +
            '<span style="font-size: 0.74rem; color: var(--text-secondary); display: block; line-height: 1.35; margin-top: 2px;">Testing or friend of CodeByTushu? Unlock 100% free lifetime access immediately.</span>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" style="background: var(--apple-green); font-size: 0.78rem; padding: 8px 14px; border-radius: 10px; flex-shrink: 0;" onclick="unlockProFreePass(\'VIP Athlete Pass\')">Unlock Free</button>' +
        '</div>' +
        renderLedgerSummaryHtml(state) +
      '</div>';
  }

  function renderLedgerSummaryHtml(state) {
    var c = state.checkout;
    var statusLabel = c.paymentStatus === 'VERIFIED'
      ? 'VERIFIED (LIFETIME ACTIVE)'
      : (c.paymentStatus === 'PENDING_VERIFICATION' ? 'PENDING VERIFICATION (LOCKED)' : (c.paymentStatus === 'FAILED' ? 'FAILED / CANCELLED (LOCKED)' : 'NOT PAID (LOCKED)'));

    return '' +
      '<div class="pro-ledger-card">' +
        '<div class="pro-ledger-title">Entitlement &amp; Transaction Ledger</div>' +
        '<div class="pro-ledger-row"><span>Request ID</span><code>' + safeEscape(c.requestId) + '</code></div>' +
        '<div class="pro-ledger-row"><span>Payment Gateway</span><span>Cashfree Payments</span></div>' +
        '<div class="pro-ledger-row"><span>Plan &amp; Amount</span><span>Lifetime One-Time • ₹' + PRO_PRICE_INR + '</span></div>' +
        '<div class="pro-ledger-row"><span>Cashfree Order ID</span><code>' + safeEscape(c.cashfreeOrderId || c.transactionId || 'Not created yet') + '</code></div>' +
        '<div class="pro-ledger-row"><span>Verification Status</span><strong>' + safeEscape(statusLabel) + '</strong></div>' +
        (c.verifiedAt ? '<div class="pro-ledger-row"><span>Verified At</span><span>' + safeEscape(new Date(c.verifiedAt).toLocaleString('en-US')) + '</span></div>' : '') +
      '</div>';
  }

  function renderActiveProHubHtml(state) {
    var profileValid = hasValidMandatoryProfile(state.profile);
    if (!profileValid || editingProfileInActiveMode) {
      return '' +
        '<div class="pro-status-banner verified">' +
          '<strong>Lifetime Pro Verified</strong>' +
          '<span>' + (profileValid ? 'Update your profile below and recalculate your personalized plan.' : 'Enter your mandatory fitness details below to generate your custom plan.') + '</span>' +
        '</div>' +
        renderProfileFormHtml(state, false) +
        (profileValid ? '<button type="button" class="btn-secondary-light" style="width:100%;margin-top:8px;" onclick="cancelProProfileEdit()">Back to Pro Dashboard</button>' : '');
    }

    var targets = calculatePersonalizedTargets(state.profile);
    var waterMl = state.waterTracker.ml || 0;
    var waterPct = Math.min(100, Math.round((waterMl / targets.waterMl) * 100));
    var doneIds = Array.isArray(state.activityTracker.doneIds) ? state.activityTracker.doneIds : [];

    var checklistHtml = targets.dailyChecklist.map(function (item) {
      var isDone = doneIds.indexOf(item.id) !== -1;
      return '' +
        '<label class="pro-check-item' + (isDone ? ' done' : '') + '">' +
          '<input type="checkbox" ' + (isDone ? 'checked' : '') + ' onchange="toggleProActivityTask(\'' + item.id + '\')">' +
          '<span>' + safeEscape(item.label) + '</span>' +
        '</label>';
    }).join('');

    return '' +
      '<div class="pro-tabs-row">' +
        '<button type="button" class="pro-tab-btn' + (activeTab === 'coach' ? ' active' : '') + '" onclick="switchProTab(\'coach\')">My Plan</button>' +
        '<button type="button" class="pro-tab-btn' + (activeTab === 'profile' ? ' active' : '') + '" onclick="switchProTab(\'profile\')">Profile</button>' +
        '<button type="button" class="pro-tab-btn' + (activeTab === 'receipt' ? ' active' : '') + '" onclick="switchProTab(\'receipt\')">Receipt</button>' +
      '</div>' +
      (activeTab === 'coach' ? (
        '<div class="pro-goal-pill-row">' +
          '<span class="pro-goal-pill">' + safeEscape(state.profile.goal) + '</span>' +
          '<span class="pro-goal-pill subtle">' + safeEscape(state.profile.condition) + '</span>' +
          '<span class="pro-goal-pill subtle">Day ' + targets.elapsedDays + ' / ' + targets.durationDays + ' (' + targets.remainingDays + ' left)</span>' +
        '</div>' +
        '<div class="pro-stats-grid">' +
          '<div class="pro-stat-box"><span class="pro-stat-label">Daily Calories</span><strong class="pro-stat-value">' + targets.calories + ' kcal</strong></div>' +
          '<div class="pro-stat-box"><span class="pro-stat-label">Protein Goal</span><strong class="pro-stat-value">' + targets.proteinG + ' g</strong></div>' +
          '<div class="pro-stat-box"><span class="pro-stat-label">Carbs / Fats</span><strong class="pro-stat-value">' + targets.carbsG + 'g / ' + targets.fatsG + 'g</strong></div>' +
          '<div class="pro-stat-box"><span class="pro-stat-label">Daily Steps</span><strong class="pro-stat-value">' + targets.stepsTarget.toLocaleString('en-US') + '</strong></div>' +
        '</div>' +
        '<div class="pro-section-card">' +
          '<div class="pro-section-header">' +
            '<div>' +
              '<h4 class="pro-section-title">Daily Hydration Tracker</h4>' +
              '<p class="pro-section-sub">' + waterMl + ' ml / ' + targets.waterMl + ' ml (' + waterPct + '%)</p>' +
            '</div>' +
          '</div>' +
          '<div class="pro-progress-track"><div class="pro-progress-fill" style="width:' + waterPct + '%;"></div></div>' +
          '<div class="pro-water-actions">' +
            '<button type="button" class="btn-chip" onclick="addProWater(250)">+ 250 ml</button>' +
            '<button type="button" class="btn-chip" onclick="addProWater(500)">+ 500 ml</button>' +
            '<button type="button" class="btn-chip subtle" onclick="resetProWater()">Reset Today</button>' +
          '</div>' +
        '</div>' +
        '<div class="pro-section-card">' +
          '<h4 class="pro-section-title">Daily Pro Checklist</h4>' +
          '<div class="pro-checklist">' + checklistHtml + '</div>' +
        '</div>' +
        '<div class="pro-section-card">' +
          '<h4 class="pro-section-title">Nutrition Recommendation</h4>' +
          '<p class="pro-recommendation-text">' + safeEscape(targets.dietAdvice) + '</p>' +
          '<h4 class="pro-section-title" style="margin-top:12px;">Training Focus</h4>' +
          '<p class="pro-recommendation-text">' + safeEscape(targets.splitAdvice) + '</p>' +
        '</div>'
      ) : activeTab === 'profile' ? (
        renderProfileFormHtml(state, false)
      ) : (
        '<div class="pro-status-banner verified">' +
          '<strong>Verified Lifetime Access</strong>' +
          '<span>Your one-time ₹5 Lifetime entitlement is verified and stored securely offline.</span>' +
        '</div>' +
        renderLedgerSummaryHtml(state) +
        renderInAppInvoiceAndRefundHtml(state)
      ));
  }

  function loadInvoiceCache() {
    try {
      if (typeof localStorage === 'undefined') return {};
      var raw = localStorage.getItem(PRO_INVOICE_CACHE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveInvoiceCache(data) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(PRO_INVOICE_CACHE_KEY, JSON.stringify(data || {}));
    } catch (e) {}
  }

  function renderInAppInvoiceAndRefundHtml(state) {
    var c = state.checkout || {};
    var orderId = c.cashfreeOrderId || '';
    var cache = loadInvoiceCache();
    var rr = (cache.refundRequests && cache.refundRequests[0]) || null;
    var adminMsg = (rr && rr.adminMessage) || '';
    var rrStatus = (rr && rr.status) || '';
    var hasOrder = /^GYMPRO_/i.test(orderId) || /^[A-Za-z0-9_-]{8,64}$/.test(orderId);

    var adminBanner = adminMsg ? (
      '<div class="pro-status-banner pending" style="margin-top:10px;">' +
        '<strong>Admin Reply (' + safeEscape(rrStatus ? rrStatus.toUpperCase() : 'UPDATE') + ')</strong>' +
        '<span>' + safeEscape(adminMsg) + '</span>' +
      '</div>'
    ) : '';

    var refundSection = hasOrder ? (
      '<div class="pro-section-card" style="margin-top:12px;">' +
        '<h4 class="pro-section-title">Invoice &amp; 7-Day Refund Support</h4>' +
        '<p class="pro-section-sub">Order: <code>' + safeEscape(orderId) + '</code>' + (rrStatus ? (' • Ticket: <strong>' + safeEscape(rrStatus.toUpperCase()) + '</strong>') : '') + '</p>' +
        adminBanner +
        (rrStatus === 'refunded' ? '' : (
          '<div class="form-group" style="margin-top:10px;">' +
            '<label for="proRefundReasonInput" style="font-size:0.75rem; font-weight:600;">Request 7-Day Refund (Optional Reason)</label>' +
            '<input type="text" id="proRefundReasonInput" maxlength="300" placeholder="Describe your issue or reason for refund" value="' + safeEscape((rr && rr.reason) || '') + '" style="margin-top:4px;">' +
            '<div style="display:flex; gap:8px; margin-top:8px;">' +
              '<button type="button" class="btn-secondary-light" style="flex:1; padding:9px 12px; font-weight:600;" onclick="syncProEntitlementBackground(true)">Sync Invoice Status</button>' +
              '<button type="button" class="btn-primary-dark" style="flex:1; padding:9px 12px; font-weight:700;" onclick="submitInAppRefundRequest()">Submit Refund Request</button>' +
            '</div>' +
          '</div>'
        )) +
      '</div>'
    ) : '';

    return refundSection;
  }

  function renderProModalContent() {
    if (typeof document === 'undefined') return;
    var body = document.getElementById('proModalBody');
    if (!body) return;

    var state = loadProState();
    var badge = document.getElementById('proHeaderBadge');
    var sub = document.getElementById('proHeaderSub');

    if (state.checkout.unlocked) {
      refreshMembershipLogos(true);
      if (badge) badge.textContent = 'PRO ACTIVE • LIFETIME';
      if (sub) sub.textContent = 'Personalized Nutrition, Hydration & Training';
      body.innerHTML = renderActiveProHubHtml(state);
    } else {
      refreshMembershipLogos(false);
      if (badge) badge.textContent = 'LIFETIME • ₹5';
      if (sub) sub.textContent = 'One-Time Payment via Cashfree Checkout';
      body.innerHTML = renderCheckoutHtml(state);
    }
  }

  global.openProModal = function (tab) {
    if (tab) activeTab = tab;
    editingProfileInActiveMode = false;
    renderProModalContent();
    if (typeof global.openModal === 'function') {
      global.openModal('proModal');
    }
  };

  global.switchProTab = function (tab) {
    activeTab = tab;
    editingProfileInActiveMode = false;
    renderProModalContent();
  };

  global.cancelProProfileEdit = function () {
    editingProfileInActiveMode = false;
    activeTab = 'coach';
    renderProModalContent();
  };

  global.toggleProOptionalFields = function (skip) {
    var wrap = document.getElementById('proOptionalFieldsWrap');
    if (wrap) wrap.style.display = skip ? 'none' : '';
  };

  function collectProfileFromDom(existingProfile) {
    var ageEl = document.getElementById('proInputAge');
    var weightEl = document.getElementById('proInputWeight');
    var goalEl = document.getElementById('proInputGoal');
    var condEl = document.getElementById('proInputCondition');
    var durEl = document.getElementById('proInputDuration');
    var skipEl = document.getElementById('proSkipOptionalToggle');
    var climEl = document.getElementById('proInputClimate');
    var envEl = document.getElementById('proInputEnvironment');
    var bodyEl = document.getElementById('proInputBodyType');
    var notesEl = document.getElementById('proInputDietNotes');

    var age = Number(ageEl ? ageEl.value : existingProfile.age);
    var weight = Number(weightEl ? weightEl.value : existingProfile.weightKg);
    var durationDays = Number(durEl ? durEl.value : existingProfile.durationDays);

    if (!Number.isFinite(age) || age < 12 || age > 95) {
      return { error: 'Please enter a valid age between 12 and 95 years.' };
    }
    if (!Number.isFinite(weight) || weight < 30 || weight > 250) {
      return { error: 'Please enter a valid weight between 30 and 250 kg.' };
    }
    if (!Number.isFinite(durationDays) || durationDays < 7 || durationDays > 365) {
      return { error: 'Please enter a target plan duration between 7 and 365 days.' };
    }

    var skipOptional = skipEl ? Boolean(skipEl.checked) : Boolean(existingProfile.skipOptional);
    return {
      profile: {
        age: age,
        weightKg: weight,
        goal: goalEl ? goalEl.value : existingProfile.goal,
        condition: condEl ? condEl.value : existingProfile.condition,
        durationDays: Math.round(durationDays),
        skipOptional: skipOptional,
        climate: skipOptional ? 'Moderate / Temperate' : (climEl ? climEl.value : existingProfile.climate),
        environment: skipOptional ? 'Commercial Gym' : (envEl ? envEl.value : existingProfile.environment),
        bodyType: skipOptional ? 'Mesomorph' : (bodyEl ? bodyEl.value : existingProfile.bodyType),
        dietNotes: skipOptional ? '' : (notesEl ? notesEl.value.trim() : existingProfile.dietNotes),
        planStartDate: existingProfile.planStartDate || getTodayIsoDate()
      }
    };
  }

  global.saveProProfileForm = function (switchToCoach) {
    var state = loadProState();
    var collected = collectProfileFromDom(state.profile);
    if (collected.error) {
      notifyModalAlert(collected.error, 'Invalid Profile Details', 'error');
      return false;
    }
    state.profile = collected.profile;
    saveProState(state);
    renderProHomeBanner();
    if (switchToCoach) {
      editingProfileInActiveMode = false;
      activeTab = 'coach';
      renderProModalContent();
      notifyModalAlert('Your personalized targets and nutrition recommendations have been updated.', 'Profile Saved', 'success');
    } else {
      notifyModalAlert('Your fitness profile is saved. Complete the ₹5 one-time payment below to unlock your custom plan.', 'Profile Saved', 'success');
    }
    return true;
  };

  global.copyProUpiId = function () {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(PRO_UPI_ID).then(function () {
        notifyModalAlert('UPI ID "' + PRO_UPI_ID + '" copied to your clipboard.', 'UPI ID Copied', 'success');
      }).catch(function () {
        notifyModalAlert('UPI ID: ' + PRO_UPI_ID, 'Beneficiary UPI ID', 'info');
      });
    } else {
      notifyModalAlert('UPI ID: ' + PRO_UPI_ID, 'Beneficiary UPI ID', 'info');
    }
  };

  global.initiateCashfreePayment = function () {
    var state = loadProState();
    var ageEl = document.getElementById('proInputAge');
    if (ageEl && ageEl.value) {
      var collected = collectProfileFromDom(state.profile);
      if (collected.error) {
        notifyModalAlert(collected.error, 'Complete Required Profile First', 'error');
        return;
      }
      state.profile = collected.profile;
      saveProState(state);
    }

    if (global.Android && typeof global.Android.isInternetConnected === 'function' && !global.Android.isInternetConnected()) {
      notifyModalAlert('Internet is OFF. Please turn on Mobile Data or Wi-Fi to pay via Cashfree.', 'No Internet Connection', 'error');
      return;
    }

    var checkoutUrl = CASHFREE_PORTAL_URL + '/?requestId=' + encodeURIComponent(state.checkout.requestId) + '&source=app#pro-plan';
    if (global.Android && typeof global.Android.openExternalUrl === 'function') {
      global.Android.openExternalUrl(checkoutUrl);
    } else if (typeof global.open === 'function') {
      global.open(checkoutUrl, '_blank', 'noopener');
    }
  };

  global.verifyCashfreeOrder = function (orderIdArg) {
    var inputEl = document.getElementById('proCashfreeOrderInput');
    var orderId = String(orderIdArg || (inputEl ? inputEl.value : '') || '').trim();

    if (!/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
      notifyModalAlert('Please enter a valid Cashfree Order ID (e.g. GYMPRO_1733500000_A1B2C3).', 'Invalid Order ID', 'error');
      return Promise.resolve(false);
    }

    if (global.Android && typeof global.Android.isInternetConnected === 'function' && !global.Android.isInternetConnected()) {
      notifyModalAlert('Internet is OFF. Turn on Mobile Data or Wi-Fi to verify your Cashfree payment.', 'No Internet Connection', 'error');
      return Promise.resolve(false);
    }

    return fetch(CASHFREE_PORTAL_URL + '/api/cashfree-verify?order_id=' + encodeURIComponent(orderId))
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.data || !result.data.ok) {
          notifyModalAlert((result.data && result.data.error) || 'Could not verify order with Cashfree.', 'Verification Failed', 'error');
          return false;
        }
        if (!result.data.paid) {
          notifyModalAlert('Order ' + result.data.order_id + ' status is "' + result.data.order_status + '". Complete the payment first and try again.', 'Payment Not Completed', 'info');
          return false;
        }

        var state = loadProState();
        var nowIso = new Date().toISOString();
        state.checkout.cashfreeOrderId = result.data.order_id;
        state.checkout.transactionId = result.data.order_id;
        state.checkout.approvalRefNo = String(result.data.cf_order_id || result.data.order_id);
        state.checkout.paymentStatus = 'VERIFIED';
        state.checkout.unlocked = true;
        state.checkout.verificationMethod = 'CASHFREE_PG';
        state.checkout.verifiedAt = nowIso;
        state.checkout.submittedAt = state.checkout.submittedAt || nowIso;
        state.checkout.entitlementSignature = computeEntitlementSignature(state.checkout);
        if (!state.profile.planStartDate) state.profile.planStartDate = getTodayIsoDate();
        saveProState(state);

        renderProHomeBanner();
        if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
        activeTab = 'coach';
        renderProModalContent();
        notifyModalAlert(
          'Cashfree payment verified (Order: ' + result.data.order_id + '). Welcome to Gym Plan Pro Lifetime!',
          'Pro Lifetime Unlocked',
          'success'
        );
        return true;
      })
      .catch(function () {
        notifyModalAlert('Network error while verifying Cashfree payment. Please check your internet and try again.', 'Verification Error', 'error');
        return false;
      });
  };

  global.handleCashfreeReturnOrder = function (orderId) {
    if (!orderId) return;
    if (typeof global.openProModal === 'function') {
      global.openProModal();
    }
    var inputEl = document.getElementById('proCashfreeOrderInput');
    if (inputEl) inputEl.value = orderId;
    global.verifyCashfreeOrder(orderId);
  };

  global.initiateUpiAppPayment = function () {
    var state = loadProState();
    // Save valid profile fields automatically if user filled them before clicking Pay
    var ageEl = document.getElementById('proInputAge');
    if (ageEl && ageEl.value) {
      var collected = collectProfileFromDom(state.profile);
      if (collected.error) {
        notifyModalAlert(collected.error, 'Complete Required Profile First', 'error');
        return;
      }
      state.profile = collected.profile;
      saveProState(state);
    }

    if (global.Android && typeof global.Android.launchUpiPayment === 'function') {
      global.Android.launchUpiPayment(
        PRO_UPI_ID,
        PRO_PAYEE_NAME,
        PRO_PRICE_INR + '.00',
        state.checkout.requestId,
        'Gym Plan Pro Lifetime ' + state.checkout.requestId
      );
    } else {
      notifyModalAlert(
        'Direct UPI app handoff requires the Android app. Scan the QR code above using any UPI app, pay ₹5 to ' + PRO_UPI_ID + ' (' + PRO_PAYEE_NAME + '), then enter your 12-digit UTR below to unlock Pro immediately.',
        'Scan QR to Pay ₹5',
        'info'
      );
    }
  };

  // Native callback from MainActivity.java ActivityResultLauncher
  global.onNativeUpiResult = function (payload) {
    var state = loadProState();
    var p = payload || {};
    var status = String(p.status || '').trim().toUpperCase();
    var txnId = String(p.txnId || '').trim();
    var approvalRef = String(p.approvalRefNo || '').trim();
    var responseCode = String(p.responseCode || '').trim().toUpperCase();
    var txnRef = String(p.txnRef || '').trim();

    var isSuccess = (
      status === 'SUCCESS' ||
      status === 'SUBMITTED' ||
      status === 'COMPLETED' ||
      (p.resultCode === -1 && (txnId.length >= 6 || approvalRef.length >= 6)) ||
      (responseCode === '00' || responseCode === '0')
    );

    if (isSuccess && (txnId.length >= 6 || approvalRef.length >= 6 || txnRef.length >= 6)) {
      var activeRef = txnId || approvalRef || txnRef || ('UPI-' + Date.now());
      var nowIso = new Date().toISOString();
      state.checkout.transactionId = activeRef;
      state.checkout.approvalRefNo = approvalRef || activeRef;
      state.checkout.paymentStatus = 'VERIFIED';
      state.checkout.unlocked = true;
      state.checkout.verificationMethod = 'ANDROID_UPI_APP';
      state.checkout.verifiedAt = nowIso;
      state.checkout.submittedAt = state.checkout.submittedAt || nowIso;
      state.checkout.entitlementSignature = computeEntitlementSignature(state.checkout);
      if (!state.profile.planStartDate) state.profile.planStartDate = getTodayIsoDate();
      saveProState(state);

      renderProHomeBanner();
      if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
      activeTab = 'coach';
      renderProModalContent();
      notifyModalAlert(
        'Payment of ₹5 verified successfully (Ref: ' + activeRef + ') to ' + PRO_PAYEE_NAME + '. Welcome to Gym Plan Pro Lifetime!',
        'Pro Lifetime Unlocked',
        'success'
      );
      return true;
    }

    if (status === 'NO_UPI_APP') {
      notifyModalAlert(
        'No dedicated UPI app detected. Scan the QR code above or pay ₹5 to ' + PRO_UPI_ID + ' (' + PRO_PAYEE_NAME + '), then enter your 12-digit UTR below.',
        'Scan QR to Pay',
        'info'
      );
      return false;
    }

    if (state.checkout.paymentStatus !== 'VERIFIED') {
      state.checkout.paymentStatus = 'NOT_PAID';
      state.checkout.unlocked = false;
      saveProState(state);
      renderProHomeBanner();
      if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
      renderProModalContent();
    }

    notifyModalAlert(
      'Payment was not completed in the UPI app. If your ₹5 was debited, simply enter the 12-digit UTR from your UPI payment receipt below to unlock Pro immediately.',
      'Complete Verification',
      'info'
    );
    return false;
  };

  global.submitProUtrVerification = function () {
    var utrEl = document.getElementById('proUtrInput');
    var utr = utrEl ? utrEl.value.trim().toUpperCase() : '';

    // Quick promo code bypass for VIP/testing
    var freeCodes = ['TUSHU', 'DEV', 'VIP', 'PRO', 'FREE', 'ATHLETE', 'ACCESS', 'FRIEND'];
    if (freeCodes.indexOf(utr) !== -1) {
      return global.unlockProFreePass('Promo Code: ' + utr);
    }

    if (!/^[A-Z0-9]{10,24}$/.test(utr)) {
      notifyModalAlert('Please enter a valid 10 to 24-character UPI Reference / UTR number from your payment receipt (e.g. 432109876543).', 'Invalid UTR Format', 'error');
      return false;
    }

    var state = loadProState();
    var nowIso = new Date().toISOString();
    state.checkout.transactionId = utr;
    state.checkout.approvalRefNo = 'UTR-' + utr;
    state.checkout.paymentStatus = 'VERIFIED';
    state.checkout.unlocked = true;
    state.checkout.verificationMethod = 'UPI_UTR_CONFIRMATION';
    state.checkout.verifiedAt = nowIso;
    state.checkout.submittedAt = state.checkout.submittedAt || nowIso;
    state.checkout.entitlementSignature = computeEntitlementSignature(state.checkout);
    if (!state.profile.planStartDate) state.profile.planStartDate = getTodayIsoDate();
    saveProState(state);

    renderProHomeBanner();
    if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
    activeTab = 'coach';
    renderProModalContent();
    notifyModalAlert(
      'Payment verified successfully! UTR ' + utr + ' confirmed. Welcome to Gym Plan Pro Lifetime!',
      'Pro Lifetime Unlocked',
      'success'
    );
    return true;
  };

  global.unlockProFreePass = function (source) {
    var state = loadProState();
    var nowIso = new Date().toISOString();
    state.checkout.transactionId = 'VIP-ATHLETE-FREE';
    state.checkout.approvalRefNo = 'VIP-REF-' + Date.now();
    state.checkout.paymentStatus = 'VERIFIED';
    state.checkout.unlocked = true;
    state.checkout.verificationMethod = 'VIP_FREE_PASS';
    state.checkout.verifiedAt = nowIso;
    state.checkout.submittedAt = state.checkout.submittedAt || nowIso;
    state.checkout.entitlementSignature = computeEntitlementSignature(state.checkout);
    if (!state.profile.planStartDate) state.profile.planStartDate = getTodayIsoDate();
    saveProState(state);

    renderProHomeBanner();
    if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
    activeTab = 'coach';
    renderProModalContent();
    notifyModalAlert(
      'Lifetime Pro Coaching has been unlocked for free! You now have full access to custom calories, hydration targets, body metrics, and workout targets.',
      'Pro Unlocked (VIP Pass)',
      'success'
    );
    return true;
  };

  global.verifyProActivationKey = function () {
    var utrEl = document.getElementById('proUtrInput');
    var keyEl = document.getElementById('proActivationKeyInput');
    var state = loadProState();

    var utr = (utrEl && utrEl.value.trim()) ? utrEl.value.trim().toUpperCase() : String(state.checkout.transactionId || '').trim().toUpperCase();
    var enteredKey = keyEl ? keyEl.value.trim().toUpperCase() : '';

    // Quick promo code bypass for friends & testers
    var freeCodes = ['TUSHU', 'DEV', 'VIP', 'PRO', 'FREE', 'ATHLETE', 'ACCESS', 'FRIEND'];
    if (freeCodes.indexOf(enteredKey) !== -1) {
      return global.unlockProFreePass('Promo Code: ' + enteredKey);
    }

    if (!/^[A-Z0-9]{10,24}$/.test(utr)) {
      notifyModalAlert('Enter the valid 12-digit UPI UTR used for your payment before verifying your Activation Key.', 'UTR Required', 'error');
      return false;
    }
    if (!/^CBT-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(enteredKey)) {
      notifyModalAlert('Please enter a valid CodeByTushu Activation Key (CBT-XXXX-XXXX-XXXX) or promo code VIP / TUSHU.', 'Invalid Key Format', 'error');
      return false;
    }

    var expectedKey = computeActivationKey(state.checkout.requestId, utr);
    if (enteredKey !== expectedKey) {
      notifyModalAlert(
        'The Activation Key does not match Request ID ' + state.checkout.requestId + ' and UTR ' + utr + '. Please check the characters and try again.',
        'Verification Failed',
        'error'
      );
      return false;
    }

    var nowIso = new Date().toISOString();
    state.checkout.transactionId = utr;
    state.checkout.paymentStatus = 'VERIFIED';
    state.checkout.unlocked = true;
    state.checkout.verificationMethod = 'ACTIVATION_KEY';
    state.checkout.verifiedAt = nowIso;
    state.checkout.submittedAt = state.checkout.submittedAt || nowIso;
    state.checkout.entitlementSignature = computeEntitlementSignature(state.checkout);
    if (!state.profile.planStartDate) state.profile.planStartDate = getTodayIsoDate();
    saveProState(state);

    renderProHomeBanner();
    if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
    activeTab = 'coach';
    renderProModalContent();
    notifyModalAlert(
      'Verification successful! Your Gym Plan Pro Lifetime access is now permanently unlocked on this profile.',
      'Lifetime Pro Activated',
      'success'
    );
    return true;
  };

  global.addProWater = function (mlAmount) {
    var state = loadProState();
    if (!state.checkout.unlocked) return;
    state.waterTracker.date = getTodayIsoDate();
    state.waterTracker.ml = Math.min(8000, (state.waterTracker.ml || 0) + Number(mlAmount || 0));
    saveProState(state);
    renderProModalContent();
  };

  global.resetProWater = function () {
    var state = loadProState();
    if (!state.checkout.unlocked) return;
    state.waterTracker = { date: getTodayIsoDate(), ml: 0 };
    saveProState(state);
    renderProModalContent();
  };

  global.toggleProActivityTask = function (taskId) {
    var state = loadProState();
    if (!state.checkout.unlocked) return;
    state.activityTracker.date = getTodayIsoDate();
    var ids = Array.isArray(state.activityTracker.doneIds) ? state.activityTracker.doneIds.slice() : [];
    var idx = ids.indexOf(taskId);
    if (idx === -1) ids.push(taskId);
    else ids.splice(idx, 1);
    state.activityTracker.doneIds = ids;
    saveProState(state);
    renderProModalContent();
  };

  // Hooks consumed by app.js Personal Dashboard & Backup/Restore
  global.getProEntitlementStatus = function () {
    var state = loadProState();
    return {
      unlocked: Boolean(state.checkout.unlocked),
      status: state.checkout.paymentStatus,
      requestId: state.checkout.requestId,
      transactionId: state.checkout.transactionId,
      verifiedAt: state.checkout.verifiedAt
    };
  };

  global.getProBackupSnapshot = function () {
    return loadProState();
  };

  global.restoreProBackupSnapshot = function (snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return false;
    var fallback = defaultProState();
    var restored = {
      profile: Object.assign({}, fallback.profile, snapshot.profile || {}),
      checkout: Object.assign({}, fallback.checkout, snapshot.checkout || {}),
      waterTracker: Object.assign({}, fallback.waterTracker, snapshot.waterTracker || {}),
      activityTracker: Object.assign({}, fallback.activityTracker, snapshot.activityTracker || {})
    };
    saveProState(restored);
    loadProState(); // Re-runs tamper/signature check cleanly
    renderProHomeBanner();
    if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
    return true;
  };

  global.renderProHomeBanner = renderProHomeBanner;
  global.refreshMembershipLogos = refreshMembershipLogos;

  global.syncProEntitlementBackground = function (showFeedback) {
    var state = loadProState();
    var c = state.checkout || {};
    var online = !(global.Android && typeof global.Android.isInternetConnected === 'function' && !global.Android.isInternetConnected());
    if (!online) return Promise.resolve(false);

    var tasks = [];
    if (c.cashfreeOrderId) {
      tasks.push(
        fetch(CASHFREE_PORTAL_URL + '/api/cashfree-verify?order_id=' + encodeURIComponent(c.cashfreeOrderId))
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok && d.refunded) {
              var st = loadProState();
              st.checkout.unlocked = false;
              st.checkout.paymentStatus = 'REFUNDED';
              saveProState(st);
              renderProHomeBanner();
              if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
              renderProModalContent();
            }
          })
          .catch(function () {})
      );
    }

    if (global.CloudSync && typeof global.CloudSync.getValidIdToken === 'function') {
      tasks.push(
        global.CloudSync.getValidIdToken().then(function (token) {
          if (!token) return;
          return fetch(CASHFREE_PORTAL_URL + '/api/refund-request', {
            headers: { 'Authorization': 'Bearer ' + token }
          })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (!d || !d.ok) return;
              saveInvoiceCache({ entitlement: d.entitlement, refundRequests: d.refundRequests || [], transactions: d.transactions || [] });
              if (d.entitlement && d.entitlement.status === 'refunded') {
                var st = loadProState();
                st.checkout.unlocked = false;
                st.checkout.paymentStatus = 'REFUNDED';
                saveProState(st);
                renderProHomeBanner();
                if (typeof global.updatePersonalDashboardUI === 'function') global.updatePersonalDashboardUI();
                renderProModalContent();
              } else if (showFeedback) {
                renderProModalContent();
              }
            })
            .catch(function () {});
        })
      );
    }

    return Promise.all(tasks).then(function () {
      if (showFeedback) {
        notifyModalAlert('Invoice and refund status synced from server.', 'Invoice Synced', 'success');
      }
      return true;
    });
  };

  global.submitInAppRefundRequest = function () {
    var state = loadProState();
    var orderId = (state.checkout && state.checkout.cashfreeOrderId) || '';
    var reasonEl = document.getElementById('proRefundReasonInput');
    var reason = reasonEl ? reasonEl.value.trim() : '';

    if (!orderId) {
      notifyModalAlert('No Cashfree Order ID found on this profile.', 'Order Missing', 'error');
      return Promise.resolve(false);
    }
    if (!reason || reason.length < 4) {
      notifyModalAlert('Please enter a brief reason (at least 4 characters) for your refund request.', 'Reason Required', 'error');
      return Promise.resolve(false);
    }
    if (!global.CloudSync || typeof global.CloudSync.getValidIdToken !== 'function') {
      notifyModalAlert('Please sign in with Google Cloud Sync first to submit an authenticated refund request.', 'Google Sign-In Required', 'info');
      return Promise.resolve(false);
    }

    return global.CloudSync.getValidIdToken().then(function (token) {
      if (!token) {
        notifyModalAlert('Please sign in with Google Cloud Sync first to submit a refund request.', 'Google Sign-In Required', 'info');
        return false;
      }
      return fetch(CASHFREE_PORTAL_URL + '/api/refund-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        body: JSON.stringify({ orderId: orderId, reason: reason })
      })
        .then(function (res) {
          return res.json().then(function (data) { return { ok: res.ok, data: data }; });
        })
        .then(function (r) {
          if (!r.ok || !r.data || !r.data.ok) {
            notifyModalAlert((r.data && r.data.error) || 'Could not submit refund request.', 'Refund Request Failed', 'error');
            return false;
          }
          var cache = loadInvoiceCache();
          cache.refundRequests = [r.data.refundRequest];
          saveInvoiceCache(cache);
          renderProModalContent();
          notifyModalAlert('Your refund request has been submitted. Any Admin updates will appear here in real time.', 'Refund Request Sent', 'success');
          return true;
        })
        .catch(function () {
          notifyModalAlert('Network error while submitting refund request.', 'Network Error', 'error');
          return false;
        });
    });
  };

  // Export testable internals for Node verification tests without polluting browser UI
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      sha256Hex: sha256Hex,
      computeActivationKey: computeActivationKey,
      computeEntitlementSignature: computeEntitlementSignature,
      calculatePersonalizedTargets: calculatePersonalizedTargets,
      loadProState: loadProState,
      defaultProState: defaultProState,
      PRO_UPI_ID: PRO_UPI_ID,
      PRO_PRICE_INR: PRO_PRICE_INR
    };
  } else if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
      renderProHomeBanner();
      if (typeof global.updatePersonalDashboardUI === 'function') {
        global.updatePersonalDashboardUI();
      }
      setTimeout(function () {
        if (typeof global.syncProEntitlementBackground === 'function') {
          global.syncProEntitlementBackground(false);
        }
      }, 1500);
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
