"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.razorpayWebhook = exports.createRazorpayOrder = void 0;
const functions = __importStar(require("firebase-functions"));
const admin = __importStar(require("firebase-admin"));
const razorpay_1 = __importDefault(require("razorpay"));
const crypto = __importStar(require("crypto"));
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
// Server-side source of truth for subscription prices (in paise), so a client
// can never request an order for less than the real plan price. Must be kept
// in sync with the `plans` array in src/components/SubscribeModal.tsx.
const SUBSCRIPTION_PLAN_PRICES_PAISE = {
    pro: 19900, // ₹199/mo
    community: 99900, // ₹999/mo
};
// Free-form donations (isSubscription=false) have no fixed price, but we still
// enforce Razorpay's ₹1 minimum and a ₹5,00,000 cap.
const MIN_DONATION_AMOUNT_PAISE = 100; // ₹1
const MAX_DONATION_AMOUNT_PAISE = 500000 * 100; // ₹5,00,000
const getRazorpayCredentials = () => {
    var _a, _b;
    const keyId = process.env.RAZORPAY_KEY_ID ||
        process.env.VITE_RAZORPAY_KEY_ID ||
        ((_a = functions.config().razorpay) === null || _a === void 0 ? void 0 : _a.key_id);
    const keySecret = process.env.RAZORPAY_KEY_SECRET ||
        ((_b = functions.config().razorpay) === null || _b === void 0 ? void 0 : _b.key_secret);
    if (!keyId || !keySecret) {
        throw new Error('Razorpay credentials are not configured (RAZORPAY key_id/key_secret missing).');
    }
    return { keyId, keySecret };
};
const getRazorpayInstance = () => {
    const { keyId, keySecret } = getRazorpayCredentials();
    return new razorpay_1.default({ key_id: keyId, key_secret: keySecret });
};
const verifyWebhookSignature = (rawBody, signature, secret) => {
    const expected = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(signature, 'utf8');
    if (expectedBuf.length !== providedBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
};
exports.createRazorpayOrder = functions.https.onCall(async (data, context) => {
    var _a, _b, _c;
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'User must be logged in.');
    }
    if (((_b = (_a = context.auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous') {
        throw new functions.https.HttpsError('permission-denied', 'Please sign in with an account to make a payment.');
    }
    // Enforce app-level ban on payments
    const userSnap = await db.collection('users').doc(context.auth.uid).get();
    if (userSnap.exists && ((_c = userSnap.data()) === null || _c === void 0 ? void 0 : _c.status) === 'banned') {
        throw new functions.https.HttpsError('permission-denied', 'Account is suspended.');
    }
    const { amount, isSubscription, planId } = data || {};
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
        throw new functions.https.HttpsError('invalid-argument', 'Valid integer amount (in paise) is required.');
    }
    // Server-side price validation: the client cannot dictate its own subscription price.
    if (isSubscription) {
        if (typeof planId !== 'string' || !(planId in SUBSCRIPTION_PLAN_PRICES_PAISE)) {
            throw new functions.https.HttpsError('invalid-argument', 'Unknown subscription plan.');
        }
        const expectedAmount = SUBSCRIPTION_PLAN_PRICES_PAISE[planId];
        if (amount !== expectedAmount) {
            throw new functions.https.HttpsError('invalid-argument', `Amount does not match the price for plan "${planId}".`);
        }
    }
    else {
        if (amount < MIN_DONATION_AMOUNT_PAISE) {
            throw new functions.https.HttpsError('invalid-argument', 'Minimum donation amount is ₹1.');
        }
        if (amount > MAX_DONATION_AMOUNT_PAISE) {
            throw new functions.https.HttpsError('invalid-argument', 'Amount exceeds the maximum allowed donation.');
        }
    }
    try {
        const razorpay = getRazorpayInstance();
        const options = {
            amount, // amount in the smallest currency unit (paise)
            currency: 'INR',
            receipt: `receipt_${context.auth.uid}_${Date.now()}`
        };
        const order = await razorpay.orders.create(options);
        // Store pending order context to verify later in webhook
        await db.collection('donations_pending').doc(order.id).set({
            userId: context.auth.uid,
            amountPaise: amount,
            amount: amount / 100,
            currency: 'INR',
            isSubscription: Boolean(isSubscription),
            planId: planId || null,
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });
        return {
            id: order.id,
            currency: order.currency,
            amount: order.amount
        };
    }
    catch (error) {
        console.error('Error creating Razorpay order:', { message: error === null || error === void 0 ? void 0 : error.message, uid: context.auth.uid });
        throw new functions.https.HttpsError('internal', 'Unable to create order.');
    }
});
exports.razorpayWebhook = functions.https.onRequest(async (req, res) => {
    var _a, _b, _c, _d, _e, _f;
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || ((_a = functions.config().razorpay) === null || _a === void 0 ? void 0 : _a.webhook_secret);
    const signature = req.headers['x-razorpay-signature'];
    if (!secret) {
        console.error('Webhook Error: RAZORPAY_WEBHOOK_SECRET is not configured.');
        res.status(500).send('Webhook not configured');
        return;
    }
    if (typeof signature !== 'string' || !signature || !req.rawBody) {
        res.status(400).send('Missing signature or raw body');
        return;
    }
    try {
        if (!verifyWebhookSignature(req.rawBody, signature, secret)) {
            res.status(400).send('Invalid signature');
            return;
        }
        const event = (_b = req.body) === null || _b === void 0 ? void 0 : _b.event;
        if (event === 'payment.captured' || event === 'order.paid') {
            const payment = (_e = (_d = (_c = req.body) === null || _c === void 0 ? void 0 : _c.payload) === null || _d === void 0 ? void 0 : _d.payment) === null || _e === void 0 ? void 0 : _e.entity;
            if (!payment || typeof payment.id !== 'string' || typeof payment.order_id !== 'string') {
                console.warn('Webhook ignored: missing payment entity', { event });
                res.status(200).send('OK (no payment entity)');
                return;
            }
            const orderId = payment.order_id;
            const paymentAmountPaise = typeof payment.amount === 'number' ? payment.amount : 0;
            const paymentCurrency = payment.currency || 'INR';
            const donationRef = db.collection('donations').doc(payment.id);
            const pendingRef = db.collection('donations_pending').doc(orderId);
            const statsRef = db.collection('global_stats').doc('metrics');
            const result = await db.runTransaction(async (transaction) => {
                var _a, _b, _c, _d;
                // 1. All reads first
                const existingDonation = await transaction.get(donationRef);
                if (existingDonation.exists && ((_a = existingDonation.data()) === null || _a === void 0 ? void 0 : _a.status) === 'successful') {
                    return 'already_processed';
                }
                const pendingSnap = await transaction.get(pendingRef);
                let userId = 'unknown';
                let isSubscription = false;
                let planId = null;
                let expectedPaise = null;
                if (pendingSnap.exists) {
                    const pendingData = pendingSnap.data();
                    userId = pendingData.userId || 'unknown';
                    isSubscription = Boolean(pendingData.isSubscription);
                    planId = pendingData.planId || null;
                    expectedPaise =
                        typeof pendingData.amountPaise === 'number'
                            ? pendingData.amountPaise
                            : Math.round((pendingData.amount || 0) * 100);
                }
                else {
                    console.error('Webhook Error: no matching donations_pending doc for order', {
                        orderId,
                        paymentId: payment.id
                    });
                }
                const userRef = userId !== 'unknown' ? db.collection('users').doc(userId) : null;
                const userSnap = userRef ? await transaction.get(userRef) : null;
                // 2. All writes second
                const amountInr = paymentAmountPaise / 100;
                const now = admin.firestore.FieldValue.serverTimestamp();
                transaction.set(donationRef, {
                    userId,
                    amount: amountInr,
                    currency: paymentCurrency,
                    status: 'successful',
                    isSubscription,
                    planId,
                    razorpayOrderId: orderId,
                    razorpayPaymentId: payment.id,
                    createdAt: now,
                    updatedAt: now
                });
                transaction.set(statsRef, {
                    totalDonations: admin.firestore.FieldValue.increment(amountInr),
                    updatedAt: now
                }, { merge: true });
                if (pendingSnap.exists) {
                    transaction.delete(pendingRef);
                }
                // Upgrade subscription only when currency & paid amount match expected plan price
                if (isSubscription && planId && userRef) {
                    const validPlan = planId === 'pro' || planId === 'community' ? planId : null;
                    const requiredPaise = validPlan ? SUBSCRIPTION_PLAN_PRICES_PAISE[validPlan] : null;
                    const amountMatches = paymentCurrency === 'INR' &&
                        requiredPaise !== null &&
                        paymentAmountPaise === requiredPaise &&
                        (expectedPaise === null || expectedPaise === requiredPaise);
                    if (validPlan && amountMatches) {
                        const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
                        const existingExpiry = (userSnap === null || userSnap === void 0 ? void 0 : userSnap.exists)
                            ? (_d = (_c = (_b = userSnap.data()) === null || _b === void 0 ? void 0 : _b.planExpiresAt) === null || _c === void 0 ? void 0 : _c.toMillis()) !== null && _d !== void 0 ? _d : 0
                            : 0;
                        const baseTime = Math.max(Date.now(), existingExpiry);
                        const planExpiresAt = new Date(baseTime + thirtyDaysMs);
                        transaction.set(userRef, {
                            plan: validPlan,
                            planExpiresAt: admin.firestore.Timestamp.fromDate(planExpiresAt)
                        }, { merge: true });
                    }
                    else {
                        console.error('Webhook Error: payment amount/currency mismatch for subscription', {
                            orderId,
                            paymentId: payment.id,
                            planId,
                            paymentAmountPaise,
                            paymentCurrency
                        });
                    }
                }
                return 'processed';
            });
            if (result === 'already_processed') {
                res.status(200).send('OK (already processed)');
                return;
            }
        }
        res.status(200).send('OK');
    }
    catch (error) {
        console.error('Webhook Error:', { message: error === null || error === void 0 ? void 0 : error.message, event: (_f = req.body) === null || _f === void 0 ? void 0 : _f.event });
        res.status(500).send('Internal Server Error');
    }
});
//# sourceMappingURL=razorpayWebhook.js.map