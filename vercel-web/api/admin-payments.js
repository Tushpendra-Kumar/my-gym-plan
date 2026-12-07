const { verifyAdminRequest, normalizeEmail } = require('./_firebase');
const { PRO_PRICE_INR, getCashfreeConfig, setCors, cfRequest } = require('./_cashfree');
const { syncOrderWithCashfree } = require('./_payment-sync');

function toIsoDateKey(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function buildAnalytics(transactions, entitlements, users, refundRequests) {
  let grossPaid = 0;
  let refundedTotal = 0;
  let successCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let refundedCount = 0;

  // Build 7-day calendar buckets
  const today = new Date();
  const dayBuckets = [];
  const dayMap = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    const entry = { date: key, label, revenue: 0, success: 0, pending: 0, failed: 0, refunded: 0 };
    dayBuckets.push(entry);
    dayMap[key] = entry;
  }

  for (const tx of transactions) {
    const st = String(tx.status || '').toUpperCase();
    const amt = Number(tx.amountInr || 0);
    const key = toIsoDateKey(tx.createdAt || tx.updatedAt);
    const bucket = key ? dayMap[key] : null;

    if (st === 'PAID') {
      grossPaid += amt;
      successCount++;
      if (bucket) {
        bucket.revenue += amt;
        bucket.success++;
      }
    } else if (st === 'REFUNDED') {
      refundedTotal += amt;
      refundedCount++;
      if (bucket) {
        bucket.refunded++;
      }
    } else if (st === 'FAILED' || st === 'EXPIRED' || st === 'CANCELLED') {
      failedCount++;
      if (bucket) {
        bucket.failed++;
      }
    } else {
      pendingCount++;
      if (bucket) {
        bucket.pending++;
      }
    }
  }

  const refundRequestsOpen = refundRequests.filter(
    (r) => r.status === 'requested' || r.status === 'accepted'
  ).length;
  const activeProUsers = entitlements.filter((e) => e.status === 'active').length;

  return {
    netRevenue: Math.max(0, grossPaid - refundedTotal),
    grossPaid,
    refundedTotal,
    counts: {
      totalOrders: transactions.length,
      success: successCount,
      pending: pendingCount,
      failed: failedCount,
      refunded: refundedCount,
      refundRequestsOpen,
      totalUsers: users.length,
      activeProUsers
    },
    dailySeries: dayBuckets,
    funnel: {
      totalUsers: users.length,
      checkoutInitiated: transactions.length,
      paidOrders: successCount + refundedCount,
      activePro: activeProUsers
    }
  };
}

async function fetchAdminSnapshot(db) {
  const [txSnap, entSnap, usersSnap, rrSnap] = await Promise.all([
    db.collection('payment_transactions').orderBy('createdAt', 'desc').limit(500).get().catch(() => db.collection('payment_transactions').limit(500).get()),
    db.collection('pro_entitlements').limit(500).get(),
    db.collection('users').limit(500).get(),
    db.collection('refund_requests').limit(500).get()
  ]);

  const transactions = txSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const entitlements = entSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const users = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => String(b.lastSyncAt || b.updatedAt || '').localeCompare(String(a.lastSyncAt || a.updatedAt || '')));
  const refundRequests = rrSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  const analytics = buildAnalytics(transactions, entitlements, users, refundRequests);
  return { transactions, entitlements, users, refundRequests, analytics };
}

async function applyRefundMutation(db, { orderId, status, adminMessage, refundId, isManualRefund }) {
  const cleanOrderId = String(orderId || '').trim();
  const nowIso = new Date().toISOString();

  await db.runTransaction(async (transaction) => {
    const txRef = db.collection('payment_transactions').doc(cleanOrderId);
    const rrRef = db.collection('refund_requests').doc(cleanOrderId);

    const txSnap = await transaction.get(txRef);
    const rrSnap = await transaction.get(rrRef);
    const txData = txSnap.exists ? txSnap.data() || {} : {};
    const rrData = rrSnap.exists ? rrSnap.data() || {} : {};

    const emailLower = normalizeEmail(txData.emailLower || txData.customerEmail || rrData.emailLower);
    const entRef = emailLower ? db.collection('pro_entitlements').doc(emailLower) : null;
    const entSnap = entRef ? await transaction.get(entRef) : null;
    const entData = entSnap && entSnap.exists ? entSnap.data() || {} : {};

    if (status === 'refunded') {
      transaction.set(
        txRef,
        {
          orderId: cleanOrderId,
          status: 'REFUNDED',
          refundId: refundId || txData.refundId || (isManualRefund ? `MANUAL_${Date.now()}` : ''),
          refundStatus: 'SUCCESS',
          refundedAt: txData.refundedAt || nowIso,
          updatedAt: nowIso
        },
        { merge: true }
      );

      if (entRef) {
        transaction.set(
          entRef,
          {
            emailLower,
            plan: entData.plan || txData.plan || 'pro_lifetime',
            status: 'refunded',
            lastOrderId: cleanOrderId,
            revokedAt: nowIso,
            source: isManualRefund ? 'admin_manual_refund' : 'cashfree_refund',
            updatedAt: nowIso
          },
          { merge: true }
        );
      }
    }

    const rrPayload = {
      orderId: cleanOrderId,
      emailLower: emailLower || rrData.emailLower || '',
      customerName: txData.customerName || rrData.customerName || '',
      amountInr: Number(txData.amountInr || rrData.amountInr || PRO_PRICE_INR),
      createdAt: rrData.createdAt || nowIso,
      updatedAt: nowIso
    };
    if (status) rrPayload.status = status;
    if (adminMessage !== undefined) rrPayload.adminMessage = String(adminMessage);
    if (refundId) rrPayload.refundId = refundId;
    if (status === 'accepted') rrPayload.acceptedAt = nowIso;
    if (status === 'declined') rrPayload.declinedAt = nowIso;
    if (status === 'refunded') rrPayload.refundedAt = nowIso;

    transaction.set(rrRef, rrPayload, { merge: true });
  });
}

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  let ctx;
  try {
    ctx = await verifyAdminRequest(req);
  } catch (authErr) {
    return res.status(authErr.statusCode || 401).json({
      ok: false,
      error: authErr.message || 'Unauthorized'
    });
  }

  const { db } = ctx;
  const cfg = getCashfreeConfig();

  try {
    if (req.method === 'GET') {
      const shouldSync = String((req.query && req.query.sync) || '') === '1';
      if (shouldSync && cfg.appId && cfg.secretKey) {
        const pendingSnap = await db.collection('payment_transactions').where('status', '==', 'PENDING').limit(20).get();
        await Promise.all(
          pendingSnap.docs.map((d) => syncOrderWithCashfree(cfg, d.id).catch(() => null))
        );
      }
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, mode: cfg.mode, ...snapshot });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const action = String(body.action || '').trim();
    const orderId = String(body.orderId || body.order_id || '').trim();
    const adminMessage = body.adminMessage !== undefined ? String(body.adminMessage).trim() : undefined;

    if (action === 'sync_pending') {
      if (!cfg.appId || !cfg.secretKey) {
        return res.status(500).json({ ok: false, error: 'Cashfree credentials missing in Vercel env.' });
      }
      const pendingSnap = await db.collection('payment_transactions').where('status', '==', 'PENDING').limit(25).get();
      let syncedCount = 0;
      for (const d of pendingSnap.docs) {
        try {
          await syncOrderWithCashfree(cfg, d.id);
          syncedCount++;
        } catch (e) {}
      }
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, syncedCount, mode: cfg.mode, ...snapshot });
    }

    if (!orderId) {
      return res.status(400).json({ ok: false, error: 'orderId is required.' });
    }

    if (action === 'sync_order') {
      if (!cfg.appId || !cfg.secretKey) {
        return res.status(500).json({ ok: false, error: 'Cashfree credentials missing in Vercel env.' });
      }
      const synced = await syncOrderWithCashfree(cfg, orderId);
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, syncedStatus: synced.status, ...snapshot });
    }

    if (action === 'accept_refund') {
      const msg = adminMessage || 'Your refund request has been accepted. Your refund will be processed within 24 hours.';
      await applyRefundMutation(db, { orderId, status: 'accepted', adminMessage: msg });
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, message: 'Refund accepted (24h notice sent).', ...snapshot });
    }

    if (action === 'update_refund_message') {
      if (!adminMessage) {
        return res.status(400).json({ ok: false, error: 'Message text is required.' });
      }
      await applyRefundMutation(db, { orderId, adminMessage });
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, message: 'Reply synced to user invoice.', ...snapshot });
    }

    if (action === 'decline_refund') {
      const msg = adminMessage || 'Your refund request was declined after review. Contact support@codebytushu.com if you need help.';
      await applyRefundMutation(db, { orderId, status: 'declined', adminMessage: msg });
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, message: 'Refund request declined.', ...snapshot });
    }

    if (action === 'trigger_cashfree_refund') {
      if (!cfg.appId || !cfg.secretKey) {
        return res.status(500).json({ ok: false, error: 'Cashfree credentials missing in Vercel env.' });
      }
      const txDoc = await db.collection('payment_transactions').doc(orderId).get();
      if (!txDoc.exists) {
        return res.status(404).json({ ok: false, error: `Order ${orderId} not found.` });
      }
      const txData = txDoc.data() || {};
      const refundAmount = Number(body.refundAmount || txData.amountInr || PRO_PRICE_INR);
      const refundId = `REF_${orderId}_${Date.now().toString().slice(-5)}`.slice(0, 40);
      const refundNote = (adminMessage || 'Admin approved refund via Gym Plan Portal').slice(0, 100);

      const cfRefund = await cfRequest(cfg, `/orders/${encodeURIComponent(orderId)}/refunds`, {
        method: 'POST',
        body: {
          refund_amount: refundAmount,
          refund_id: refundId,
          refund_note: refundNote
        }
      });

      if (!cfRefund.ok) {
        return res.status(cfRefund.status || 502).json({
          ok: false,
          error: (cfRefund.data && cfRefund.data.message) || 'Cashfree Refund API rejected the request.',
          details: cfRefund.data
        });
      }

      const finalMsg = adminMessage || `Refund of ₹${refundAmount} initiated via Cashfree (Ref: ${refundId}). Pro access has been revoked.`;
      await applyRefundMutation(db, {
        orderId,
        status: 'refunded',
        adminMessage: finalMsg,
        refundId: String((cfRefund.data && cfRefund.data.cf_refund_id) || refundId),
        isManualRefund: false
      });
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, refund: cfRefund.data, ...snapshot });
    }

    if (action === 'mark_refunded') {
      const msg = adminMessage || 'Refund marked as completed by Admin. Pro access has been revoked.';
      await applyRefundMutation(db, {
        orderId,
        status: 'refunded',
        adminMessage: msg,
        isManualRefund: true
      });
      const snapshot = await fetchAdminSnapshot(db);
      return res.status(200).json({ ok: true, message: 'Marked as refunded and Pro revoked.', ...snapshot });
    }

    return res.status(400).json({ ok: false, error: `Unknown admin action: ${action}` });
  } catch (err) {
    console.error('[Admin Payments Error]', err);
    return res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
  }
};
