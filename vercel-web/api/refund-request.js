const { verifyBearerUser } = require('./_firebase');
const { PRO_PRICE_INR, setCors } = require('./_cashfree');

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  let ctx;
  try {
    ctx = await verifyBearerUser(req);
  } catch (authErr) {
    return res.status(authErr.statusCode || 401).json({
      ok: false,
      error: authErr.message || 'Sign in required'
    });
  }

  const { db, emailLower, decoded } = ctx;
  if (!emailLower) {
    return res.status(400).json({ ok: false, error: 'Authenticated Google email is required.' });
  }

  try {
    if (req.method === 'GET') {
      const [entSnap, txSnap, rrSnap] = await Promise.all([
        db.collection('pro_entitlements').doc(emailLower).get(),
        db.collection('payment_transactions').where('emailLower', '==', emailLower).limit(25).get(),
        db.collection('refund_requests').where('emailLower', '==', emailLower).limit(25).get()
      ]);

      const entitlement = entSnap.exists ? entSnap.data() : null;
      const transactions = txSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      const refundRequests = rrSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

      return res.status(200).json({
        ok: true,
        emailLower,
        entitlement,
        transactions,
        refundRequests
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const orderId = String(body.orderId || body.order_id || '').trim();
    const reason = String(body.reason || '').trim().slice(0, 500);

    if (!/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
      return res.status(400).json({ ok: false, error: 'Valid Cashfree Order ID is required.' });
    }
    if (!reason || reason.length < 4) {
      return res.status(400).json({ ok: false, error: 'Please enter a brief refund reason.' });
    }

    const nowIso = new Date().toISOString();
    const txRef = db.collection('payment_transactions').doc(orderId);
    const rrRef = db.collection('refund_requests').doc(orderId);

    const saved = await db.runTransaction(async (transaction) => {
      const txSnap = await transaction.get(txRef);
      const rrSnap = await transaction.get(rrRef);

      if (!txSnap.exists) {
        const err = new Error('Order record not found. Verify your Cashfree Order ID first.');
        err.statusCode = 404;
        throw err;
      }

      const txData = txSnap.data() || {};
      const txEmail = String(txData.emailLower || txData.customerEmail || '').trim().toLowerCase();
      if (txEmail && txEmail !== emailLower) {
        const err = new Error('This order belongs to a different email account.');
        err.statusCode = 403;
        throw err;
      }

      const txStatus = String(txData.status || '').toUpperCase();
      if (txStatus === 'REFUNDED') {
        const err = new Error('This order has already been refunded.');
        err.statusCode = 400;
        throw err;
      }
      if (txStatus !== 'PAID') {
        const err = new Error('Only paid orders are eligible for refund requests.');
        err.statusCode = 400;
        throw err;
      }

      // Check 7-day refund eligibility window
      const paidDate = new Date(txData.paidAt || txData.createdAt || nowIso);
      const ageDays = (Date.now() - paidDate.getTime()) / 86400000;
      if (!Number.isNaN(ageDays) && ageDays > 7) {
        const err = new Error('The 7-day refund request window has expired for this order.');
        err.statusCode = 400;
        throw err;
      }

      const existingRr = rrSnap.exists ? rrSnap.data() || {} : {};
      const nextPayload = {
        orderId,
        emailLower,
        customerName: txData.customerName || decoded.name || '',
        amountInr: Number(txData.amountInr || PRO_PRICE_INR),
        status: existingRr.status === 'refunded' ? 'refunded' : 'requested',
        reason,
        adminMessage: existingRr.adminMessage || '',
        createdAt: existingRr.createdAt || nowIso,
        updatedAt: nowIso
      };

      transaction.set(rrRef, nextPayload, { merge: true });
      return nextPayload;
    });

    return res.status(200).json({ ok: true, refundRequest: saved });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      ok: false,
      error: err.message || 'Refund request failed.'
    });
  }
};
