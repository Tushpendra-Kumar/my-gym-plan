const CASHFREE_API_VERSION = '2023-08-01';
const PRO_PRICE_INR = 5;

function detectIsProd(appId, secretKey, rawEnv) {
  if (rawEnv === 'PRODUCTION' || rawEnv === 'PROD' || rawEnv === 'LIVE') return true;
  if (rawEnv === 'SANDBOX' || rawEnv === 'TEST') return false;

  // Auto-detect from Cashfree key prefixes when CASHFREE_ENV is not set
  if (secretKey.startsWith('cfsk_ma_prod_')) return true;
  if (secretKey.startsWith('cfsk_ma_test_') || appId.toUpperCase().startsWith('TEST')) return false;
  return Boolean(appId && secretKey);
}

function getCashfreeConfig() {
  const appId = String(process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = String(process.env.CASHFREE_SECRET_KEY || '').trim();
  const rawEnv = String(process.env.CASHFREE_ENV || '').trim().toUpperCase();
  const isProd = detectIsProd(appId, secretKey, rawEnv);

  return {
    appId,
    secretKey,
    isProd,
    mode: isProd ? 'production' : 'sandbox',
    baseUrl: isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
    apiVersion: CASHFREE_API_VERSION
  };
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function getRequestOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

async function cfRequest(cfg, endpointPath, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    'x-api-version': cfg.apiVersion,
    'x-client-id': cfg.appId,
    'x-client-secret': cfg.secretKey
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${cfg.baseUrl}${endpointPath}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = {};
  }
  return { ok: res.ok, status: res.status, data };
}

module.exports = {
  PRO_PRICE_INR,
  getCashfreeConfig,
  setCors,
  getRequestOrigin,
  cfRequest
};
