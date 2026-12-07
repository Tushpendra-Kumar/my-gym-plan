const admin = require('firebase-admin');

const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || 'tushpendrakumar@gmail.com')
  .trim()
  .toLowerCase();

function parseServiceAccount(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) return null;

  // Support either plain JSON string or base64-encoded JSON
  try {
    return JSON.parse(raw);
  } catch (e) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8');
      return JSON.parse(decoded);
    } catch (e2) {
      throw new Error('Invalid FIREBASE_SERVICE_ACCOUNT_JSON format in Vercel environment variables.');
    }
  }
}

function getFirebaseAdmin() {
  if (!admin.apps.length) {
    const serviceAccount = parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!serviceAccount) {
      throw new Error('Missing FIREBASE_SERVICE_ACCOUNT_JSON in Vercel environment variables.');
    }
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  }
  return {
    admin,
    auth: admin.auth(),
    db: admin.firestore()
  };
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function extractBearerToken(req) {
  const authHeader = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return '';
  }
  return authHeader.slice(7).trim();
}

async function verifyBearerUser(req) {
  const token = extractBearerToken(req);
  if (!token) {
    const err = new Error('Missing Authorization Bearer token.');
    err.statusCode = 401;
    throw err;
  }
  const { auth, db } = getFirebaseAdmin();
  const decoded = await auth.verifyIdToken(token);
  const emailLower = normalizeEmail(decoded.email);
  return {
    decoded,
    uid: decoded.uid,
    emailLower,
    db,
    admin
  };
}

async function verifyAdminRequest(req) {
  const ctx = await verifyBearerUser(req);
  if (!ctx.emailLower || ctx.emailLower !== ADMIN_EMAIL) {
    const err = new Error('Forbidden: Admin access is restricted.');
    err.statusCode = 403;
    throw err;
  }
  return ctx;
}

module.exports = {
  ADMIN_EMAIL,
  getFirebaseAdmin,
  normalizeEmail,
  verifyBearerUser,
  verifyAdminRequest
};
