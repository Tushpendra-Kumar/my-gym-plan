const { getCashfreeConfig, setCors } = require('./_cashfree');

module.exports = async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const cfg = getCashfreeConfig();
  if (!cfg.appId || !cfg.secretKey) {
    return res.status(500).json({
      ok: false,
      error: 'Missing CASHFREE_APP_ID or CASHFREE_SECRET_KEY in Vercel environment variables.'
    });
  }

  const orderId = String((req.query && req.query.order_id) || '').trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
    return res.status(400).json({ ok: false, error: 'Invalid order_id.' });
  }

  try {
    const cfRes = await fetch(`${cfg.baseUrl}/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: {
        'x-api-version': cfg.apiVersion,
        'x-client-id': cfg.appId,
        'x-client-secret': cfg.secretKey
      }
    });

    const data = await cfRes.json();
    if (!cfRes.ok) {
      return res.status(cfRes.status || 502).json({
        ok: false,
        error: data.message || 'Failed to verify order with Cashfree.'
      });
    }

    const orderStatus = String(data.order_status || '').toUpperCase();
    return res.status(200).json({
      ok: true,
      order_id: data.order_id,
      cf_order_id: data.cf_order_id,
      order_status: orderStatus,
      paid: orderStatus === 'PAID',
      order_amount: data.order_amount,
      order_currency: data.order_currency,
      order_tags: data.order_tags || null
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Order verification request failed.'
    });
  }
};
