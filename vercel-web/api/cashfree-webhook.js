const crypto = require('crypto');
const { getCashfreeConfig } = require('./_cashfree');
const { syncOrderWithCashfree } = require('./_payment-sync');

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function verifySignature(secretKey, timestamp, rawBody, signature) {
  const expected = crypto
    .createHmac('sha256', secretKey)
    .update(String(timestamp) + rawBody)
    .digest('base64');

  const sigBuf = Buffer.from(String(signature), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

async function handler(req, res) {
  const cfg = getCashfreeConfig();

  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      endpoint: 'cashfree-webhook',
      mode: cfg.mode
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!cfg.secretKey) {
    return res.status(500).json({ ok: false, error: 'Missing CASHFREE_SECRET_KEY' });
  }

  try {
    const rawBody = await readRawBody(req);
    const signature = req.headers['x-webhook-signature'];
    const timestamp = req.headers['x-webhook-timestamp'];

    if (!signature || !timestamp) {
      return res.status(400).json({ ok: false, error: 'Missing Cashfree webhook headers' });
    }

    if (!verifySignature(cfg.secretKey, timestamp, rawBody, signature)) {
      return res.status(401).json({ ok: false, error: 'Invalid webhook signature' });
    }

    const event = JSON.parse(rawBody || '{}');
    const eventType = event.type || 'UNKNOWN';
    const orderId = event.data && event.data.order && event.data.order.order_id;
    const paymentStatus = event.data && event.data.payment && event.data.payment.payment_status;

    console.log('[Cashfree Webhook]', { eventType, orderId, paymentStatus });

    let syncedStatus = null;
    if (orderId) {
      try {
        const synced = await syncOrderWithCashfree(cfg, orderId);
        syncedStatus = synced.status;
      } catch (syncErr) {
        console.warn('[Webhook Sync Warning]', syncErr.message);
      }
    }

    return res.status(200).json({
      ok: true,
      received: true,
      eventType,
      orderId,
      paymentStatus,
      syncedStatus
    });
  } catch (err) {
    console.error('[Cashfree Webhook Error]', err.message);
    return res.status(500).json({ ok: false, error: 'Webhook processing failed' });
  }
}

handler.config = {
  api: {
    bodyParser: false
  }
};

module.exports = handler;
