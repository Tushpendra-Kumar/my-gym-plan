const { getFirebaseAdmin, normalizeEmail } = require('./_firebase');
const { PRO_PRICE_INR, cfRequest } = require('./_cashfree');

const REFUND_ACTIVE_STATUSES = new Set(['SUCCESS', 'PENDING', 'PENDING_APPROVAL', 'ONHOLD']);

function extractPaymentMethod(paymentObj) {
  if (!paymentObj || !paymentObj.payment_method) return 'cashfree';
  const pm = paymentObj.payment_method;
  if (pm.upi) return 'UPI';
  if (pm.card) return 'Card';
  if (pm.netbanking) return 'NetBanking';
  if (pm.app) return 'Wallet';
  const keys = Object.keys(pm);
  return keys.length ? keys[0].toUpperCase() : 'cashfree';
}

function extractFailureReason(orderData, paymentsArr) {
  const arr = Array.isArray(paymentsArr) ? paymentsArr : [];
  const failedItem = arr.find((p) => {
    const st = String((p && p.payment_status) || '').toUpperCase();
    return st === 'FAILED' || st === 'USER_DROPPED' || st === 'CANCELLED' || st === 'VOID';
  });
  if (failedItem) {
    return (
      (failedItem.error_details && (failedItem.error_details.error_description || failedItem.error_details.error_reason)) ||
      failedItem.payment_message ||
      failedItem.payment_status ||
      'Payment failed'
    );
  }
  const orderStatus = String((orderData && orderData.order_status) || '').toUpperCase();
  if (orderStatus === 'EXPIRED') return 'Order expired before payment completion';
  if (orderStatus === 'TERMINATED' || orderStatus === 'CANCELLED') return 'Order cancelled';
  return '';
}

async function logPendingOrder(orderInput) {
  let db;
  try {
    ({ db } = getFirebaseAdmin());
  } catch (e) {
    // Allow Cashfree checkout to proceed if Firebase Admin isn't configured yet,
    // while reporting warning in logs
    console.warn('[Firestore Pending Log Skipped]', e.message);
    return { logged: false, warning: e.message };
  }

  const orderId = String(orderInput.orderId || '').trim();
  const emailLower = normalizeEmail(orderInput.customerEmail);
  const nowIso = new Date().toISOString();
  const txRef = db.collection('payment_transactions').doc(orderId);

  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(txRef);
    const existing = snap.exists ? snap.data() || {} : {};
    const existingStatus = String(existing.status || '').toUpperCase();
    // Preserve terminal/paid statuses
    const preservedStatus = (existingStatus === 'PAID' || existingStatus === 'REFUNDED')
      ? existingStatus
      : 'PENDING';

    transaction.set(
      txRef,
      {
        orderId,
        cfOrderId: orderInput.cfOrderId || existing.cfOrderId || null,
        customerName: orderInput.customerName || existing.customerName || '',
        customerEmail: orderInput.customerEmail || existing.customerEmail || '',
        emailLower: emailLower || existing.emailLower || '',
        customerPhone: orderInput.customerPhone || existing.customerPhone || '',
        uid: orderInput.uid || existing.uid || null,
        plan: orderInput.plan || existing.plan || 'pro_lifetime',
        amountInr: Number(orderInput.amountInr || existing.amountInr || PRO_PRICE_INR),
        currency: 'INR',
        status: preservedStatus,
        paymentSessionId: orderInput.paymentSessionId || existing.paymentSessionId || '',
        checkoutUrl: orderInput.checkoutUrl || existing.checkoutUrl || '',
        requestId: orderInput.requestId || existing.requestId || '',
        source: orderInput.source || existing.source || 'web_checkout',
        mode: orderInput.mode || existing.mode || 'production',
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso
      },
      { merge: true }
    );
  });

  return { logged: true };
}

async function syncOrderWithCashfree(cfg, orderId, extraMeta = {}) {
  const cleanOrderId = String(orderId || '').trim();
  const [orderRes, paymentsRes, refundsRes] = await Promise.all([
    cfRequest(cfg, `/orders/${encodeURIComponent(cleanOrderId)}`),
    cfRequest(cfg, `/orders/${encodeURIComponent(cleanOrderId)}/payments`),
    cfRequest(cfg, `/orders/${encodeURIComponent(cleanOrderId)}/refunds`)
  ]);

  if (!orderRes.ok) {
    const err = new Error((orderRes.data && orderRes.data.message) || 'Failed to verify order with Cashfree.');
    err.statusCode = orderRes.status || 502;
    throw err;
  }

  const orderData = orderRes.data || {};
  const paymentsArr = Array.isArray(paymentsRes.data) ? paymentsRes.data : [];
  const refundsArr = Array.isArray(refundsRes.data) ? refundsRes.data : [];

  const orderStatus = String(orderData.order_status || '').toUpperCase();
  const successPayment = paymentsArr.find((p) => String((p && p.payment_status) || '').toUpperCase() === 'SUCCESS') || null;
  const anyPayment = successPayment || paymentsArr[0] || null;
  const activeRefund = refundsArr.find((r) => REFUND_ACTIVE_STATUSES.has(String((r && r.refund_status) || '').toUpperCase())) || null;

  const customerDetails = orderData.customer_details || {};
  const rawEmail = extraMeta.customerEmail || customerDetails.customer_email || '';
  const emailLower = normalizeEmail(rawEmail);
  const amountInr = Number(orderData.order_amount || PRO_PRICE_INR);
  const cfPaymentId = anyPayment ? String(anyPayment.cf_payment_id || '') : '';
  const paymentMethod = extractPaymentMethod(anyPayment);
  const failureReason = extractFailureReason(orderData, paymentsArr);
  const nowIso = new Date().toISOString();

  let dbResult = null;
  let dbWarning = '';

  try {
    const { db } = getFirebaseAdmin();
    dbResult = await db.runTransaction(async (transaction) => {
      const txRef = db.collection('payment_transactions').doc(cleanOrderId);
      const txSnap = await transaction.get(txRef);
      const existingTx = txSnap.exists ? txSnap.data() || {} : {};

      const resolvedEmailLower = emailLower || normalizeEmail(existingTx.emailLower || existingTx.customerEmail);
      const entRef = resolvedEmailLower ? db.collection('pro_entitlements').doc(resolvedEmailLower) : null;
      const refundReqRef = db.collection('refund_requests').doc(cleanOrderId);

      // Read ALL docs BEFORE any writes
      const entSnap = entRef ? await transaction.get(entRef) : null;
      const refundReqSnap = await transaction.get(refundReqRef);
      const existingEnt = entSnap && entSnap.exists ? entSnap.data() || {} : {};
      const existingStatus = String(existingTx.status || '').toUpperCase();

      let nextStatus = 'PENDING';
      if (activeRefund || existingStatus === 'REFUNDED') {
        nextStatus = 'REFUNDED';
      } else if (orderStatus === 'PAID' || Boolean(successPayment)) {
        nextStatus = 'PAID';
      } else if (existingStatus === 'PAID') {
        nextStatus = 'PAID';
      } else if (orderStatus === 'EXPIRED') {
        nextStatus = 'EXPIRED';
      } else if (['FAILED', 'TERMINATED', 'CANCELLED', 'USER_DROPPED'].includes(orderStatus) || failureReason) {
        nextStatus = 'FAILED';
      }

      const txUpdate = {
        orderId: cleanOrderId,
        cfOrderId: orderData.cf_order_id || existingTx.cfOrderId || null,
        customerName: customerDetails.customer_name || existingTx.customerName || '',
        customerEmail: rawEmail || existingTx.customerEmail || '',
        emailLower: resolvedEmailLower || '',
        customerPhone: customerDetails.customer_phone || existingTx.customerPhone || '',
        plan: existingTx.plan || 'pro_lifetime',
        amountInr: Number(existingTx.amountInr || amountInr || PRO_PRICE_INR),
        currency: orderData.order_currency || existingTx.currency || 'INR',
        status: nextStatus,
        cashfreeOrderStatus: orderStatus,
        cfPaymentId: cfPaymentId || existingTx.cfPaymentId || '',
        paymentMethod: paymentMethod || existingTx.paymentMethod || '',
        failureReason: nextStatus === 'PAID' ? '' : (failureReason || existingTx.failureReason || ''),
        refundId: activeRefund ? String(activeRefund.refund_id || activeRefund.cf_refund_id || '') : (existingTx.refundId || ''),
        refundStatus: activeRefund ? String(activeRefund.refund_status || '') : (existingTx.refundStatus || ''),
        mode: cfg.mode,
        createdAt: existingTx.createdAt || orderData.created_at || nowIso,
        paidAt: nextStatus === 'PAID' ? (existingTx.paidAt || (successPayment && successPayment.payment_completion_time) || nowIso) : (existingTx.paidAt || null),
        refundedAt: nextStatus === 'REFUNDED' ? (existingTx.refundedAt || (activeRefund && activeRefund.processed_at) || nowIso) : (existingTx.refundedAt || null),
        updatedAt: nowIso
      };

      transaction.set(txRef, txUpdate, { merge: true });

      if (entRef) {
        if (nextStatus === 'PAID') {
          transaction.set(
            entRef,
            {
              emailLower: resolvedEmailLower,
              plan: 'pro_lifetime',
              status: 'active',
              amountInr: txUpdate.amountInr,
              lastOrderId: cleanOrderId,
              grantedAt: existingEnt.status === 'active' && existingEnt.grantedAt ? existingEnt.grantedAt : nowIso,
              expiresAt: null,
              revokedAt: null,
              source: 'cashfree_pg',
              updatedAt: nowIso
            },
            { merge: true }
          );
        } else if (nextStatus === 'REFUNDED') {
          transaction.set(
            entRef,
            {
              emailLower: resolvedEmailLower,
              plan: existingEnt.plan || 'pro_lifetime',
              status: 'refunded',
              amountInr: txUpdate.amountInr,
              lastOrderId: cleanOrderId,
              revokedAt: nowIso,
              source: 'cashfree_refund',
              updatedAt: nowIso
            },
            { merge: true }
          );
        }
      }

      if (nextStatus === 'REFUNDED' && refundReqSnap.exists) {
        const rr = refundReqSnap.data() || {};
        if (rr.status !== 'refunded') {
          transaction.set(
            refundReqRef,
            {
              status: 'refunded',
              refundId: txUpdate.refundId || '',
              refundedAt: nowIso,
              updatedAt: nowIso
            },
            { merge: true }
          );
        }
      }

      return txUpdate;
    });
  } catch (e) {
    dbWarning = e.message;
    console.warn('[Firestore Sync Warning]', e.message);
  }

  const finalStatus = dbResult ? dbResult.status : (activeRefund ? 'REFUNDED' : (orderStatus === 'PAID' ? 'PAID' : orderStatus));
  const isPaidAndActive = finalStatus === 'PAID' && !activeRefund;

  return {
    orderData,
    paymentsArr,
    refundsArr,
    activeRefund,
    tx: dbResult,
    dbWarning,
    status: finalStatus,
    paid: isPaidAndActive,
    refunded: finalStatus === 'REFUNDED'
  };
}

module.exports = {
  logPendingOrder,
  syncOrderWithCashfree
};
