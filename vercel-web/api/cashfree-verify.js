const { getCashfreeConfig, setCors } = require('./_cashfree');
const { syncOrderWithCashfree } = require('./_payment-sync');

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const cfg = getCashfreeConfig();
  if (!cfg.appId || !cfg.secretKey) {
    return res.status(500).json({
      ok: false,
      error: 'Missing CASHFREE_APP_ID or CASHFREE_SECRET_KEY in Vercel environment variables.'
    });
  }

  const body = req.method === 'POST'
    ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
    : {};
  const orderId = String((req.query && req.query.order_id) || body.order_id || '').trim();
  const customerEmail = String((req.query && req.query.email) || body.email || '').trim();

  if (!/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
    return res.status(400).json({ ok: false, error: 'Invalid order_id.' });
  }

  try {
    const syncRes = await syncOrderWithCashfree(cfg, orderId, { customerEmail });
    const orderData = syncRes.orderData;

    return res.status(200).json({
      ok: true,
      order_id: orderData.order_id,
      cf_order_id: orderData.cf_order_id,
      order_status: syncRes.status,
      cashfree_order_status: String(orderData.order_status || '').toUpperCase(),
      paid: syncRes.paid,
      refunded: syncRes.refunded,
      order_amount: orderData.order_amount,
      order_currency: orderData.order_currency,
      order_tags: orderData.order_tags || null,
      payment_method: syncRes.tx ? syncRes.tx.paymentMethod : '',
      cf_payment_id: syncRes.tx ? syncRes.tx.cfPaymentId : '',
      failure_reason: syncRes.tx ? syncRes.tx.failureReason : ''
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      ok: false,
      error: err.message || 'Order verification request failed.'
    });
  }
};
