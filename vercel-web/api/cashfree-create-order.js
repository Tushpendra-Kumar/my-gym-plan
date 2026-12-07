const crypto = require('crypto');
const {
  PRO_PRICE_INR,
  getCashfreeConfig,
  setCors,
  getRequestOrigin,
  cfRequest
} = require('./_cashfree');
const { logPendingOrder } = require('./_payment-sync');

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const cfg = getCashfreeConfig();
  if (!cfg.appId || !cfg.secretKey) {
    return res.status(500).json({
      ok: false,
      error: 'Missing CASHFREE_APP_ID or CASHFREE_SECRET_KEY in Vercel environment variables.'
    });
  }

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (e) {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  const customerName = String(body.customerName || '').trim();
  const customerEmail = String(body.customerEmail || '').trim();
  const customerPhone = String(body.customerPhone || '').replace(/\D/g, '');
  const requestId = String(body.requestId || '').trim().slice(0, 48);
  const uid = body.uid ? String(body.uid).trim().slice(0, 128) : null;
  const source = String(body.source || 'web_checkout').trim().slice(0, 40);

  if (!customerName || customerName.length < 2) {
    return res.status(400).json({ ok: false, error: 'Valid full name is required.' });
  }
  if (!customerEmail || !customerEmail.includes('@')) {
    return res.status(400).json({ ok: false, error: 'Valid email address is required.' });
  }
  if (customerPhone.length !== 10) {
    return res.status(400).json({ ok: false, error: 'Valid 10-digit phone number is required.' });
  }

  const origin = getRequestOrigin(req);
  if (!origin) {
    return res.status(400).json({ ok: false, error: 'Unable to determine deployment origin.' });
  }

  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  const orderId = `GYMPRO_${Date.now()}_${rand}`;
  const customerId = `cust_${customerPhone}`;

  const orderPayload = {
    order_id: orderId,
    order_amount: PRO_PRICE_INR,
    order_currency: 'INR',
    customer_details: {
      customer_id: customerId,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone
    },
    order_meta: {
      return_url: `${origin}/?order_id={order_id}`,
      notify_url: `${origin}/api/cashfree-webhook`
    },
    order_note: requestId ? `Gym Plan Pro (${requestId})` : 'Gym Plan Pro Lifetime'
  };

  if (requestId) {
    orderPayload.order_tags = { request_id: requestId };
  }

  try {
    const cfRes = await cfRequest(cfg, '/orders', {
      method: 'POST',
      body: orderPayload
    });
    const data = cfRes.data || {};

    if (!cfRes.ok || !data.payment_session_id) {
      let errMsg = data.message || 'Cashfree order creation failed.';
      if (cfRes.status === 401) {
        errMsg = `Cashfree authentication failed in ${cfg.mode} mode. Verify CASHFREE_APP_ID, CASHFREE_SECRET_KEY, and CASHFREE_ENV in Vercel Environment Variables.`;
      }
      return res.status(cfRes.status || 502).json({
        ok: false,
        mode: cfg.mode,
        error: errMsg,
        details: data
      });
    }

    const checkoutUrl = `${origin}/?order_id=${encodeURIComponent(data.order_id)}#pro-plan`;

    await logPendingOrder({
      orderId: data.order_id,
      cfOrderId: data.cf_order_id || null,
      customerName,
      customerEmail,
      customerPhone,
      uid,
      plan: 'pro_lifetime',
      amountInr: PRO_PRICE_INR,
      paymentSessionId: data.payment_session_id,
      checkoutUrl,
      requestId,
      source,
      mode: cfg.mode
    });

    return res.status(200).json({
      ok: true,
      order_id: data.order_id,
      cf_order_id: data.cf_order_id || null,
      payment_session_id: data.payment_session_id,
      checkout_url: checkoutUrl,
      amount_inr: PRO_PRICE_INR,
      mode: cfg.mode
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Failed to connect to Cashfree.'
    });
  }
};
