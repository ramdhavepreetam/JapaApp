import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import Razorpay from 'razorpay';
import * as crypto from 'crypto';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

// Server-side source of truth for subscription prices (in paise), so a client
// can never request an order for less than the real plan price. Must be kept
// in sync with the `plans` array in src/components/SubscribeModal.tsx.
const SUBSCRIPTION_PLAN_PRICES_PAISE: Record<string, number> = {
  pro: 19900, // ₹199/mo
  community: 99900, // ₹999/mo
};

// Free-form donations (isSubscription=false) have no fixed price, but we still
// enforce Razorpay's ₹1 minimum and a ₹5,00,000 cap.
const MIN_DONATION_AMOUNT_PAISE = 100; // ₹1
const MAX_DONATION_AMOUNT_PAISE = 500000 * 100; // ₹5,00,000

const getRazorpayCredentials = () => {
  const keyId =
    process.env.RAZORPAY_KEY_ID ||
    process.env.VITE_RAZORPAY_KEY_ID ||
    functions.config().razorpay?.key_id;
  const keySecret =
    process.env.RAZORPAY_KEY_SECRET ||
    functions.config().razorpay?.key_secret;

  if (!keyId || !keySecret) {
    throw new Error('Razorpay credentials are not configured (RAZORPAY key_id/key_secret missing).');
  }

  return { keyId, keySecret };
};

const getRazorpayInstance = () => {
  const { keyId, keySecret } = getRazorpayCredentials();
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
};

const verifyWebhookSignature = (rawBody: Buffer, signature: string, secret: string): boolean => {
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

export const createRazorpayOrder = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'User must be logged in.');
  }

  if (context.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new functions.https.HttpsError(
      'permission-denied',
      'Please sign in with an account to make a payment.'
    );
  }

  // Enforce app-level ban on payments
  const userSnap = await db.collection('users').doc(context.auth.uid).get();
  if (userSnap.exists && userSnap.data()?.status === 'banned') {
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
      throw new functions.https.HttpsError(
        'invalid-argument',
        `Amount does not match the price for plan "${planId}".`
      );
    }
  } else {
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
  } catch (error: any) {
    console.error('Error creating Razorpay order:', { message: error?.message, uid: context.auth.uid });
    throw new functions.https.HttpsError('internal', 'Unable to create order.');
  }
});

export const razorpayWebhook = functions.https.onRequest(async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || functions.config().razorpay?.webhook_secret;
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

    const event = req.body?.event;

    if (event === 'payment.captured' || event === 'order.paid') {
      const payment = req.body?.payload?.payment?.entity;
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
        // 1. All reads first
        const existingDonation = await transaction.get(donationRef);
        if (existingDonation.exists && existingDonation.data()?.status === 'successful') {
          return 'already_processed' as const;
        }

        const pendingSnap = await transaction.get(pendingRef);
        let userId = 'unknown';
        let isSubscription = false;
        let planId: string | null = null;
        let expectedPaise: number | null = null;

        if (pendingSnap.exists) {
          const pendingData = pendingSnap.data()!;
          userId = pendingData.userId || 'unknown';
          isSubscription = Boolean(pendingData.isSubscription);
          planId = pendingData.planId || null;
          expectedPaise =
            typeof pendingData.amountPaise === 'number'
              ? pendingData.amountPaise
              : Math.round((pendingData.amount || 0) * 100);
        } else {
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

        transaction.set(
          statsRef,
          {
            totalDonations: admin.firestore.FieldValue.increment(amountInr),
            updatedAt: now
          },
          { merge: true }
        );

        if (pendingSnap.exists) {
          transaction.delete(pendingRef);
        }

        // Upgrade subscription only when currency & paid amount match expected plan price
        if (isSubscription && planId && userRef) {
          const validPlan = planId === 'pro' || planId === 'community' ? planId : null;
          const requiredPaise = validPlan ? SUBSCRIPTION_PLAN_PRICES_PAISE[validPlan] : null;
          const amountMatches =
            paymentCurrency === 'INR' &&
            requiredPaise !== null &&
            paymentAmountPaise === requiredPaise &&
            (expectedPaise === null || expectedPaise === requiredPaise);

          if (validPlan && amountMatches) {
            const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
            const existingExpiry = userSnap?.exists
              ? (userSnap.data()?.planExpiresAt as admin.firestore.Timestamp | undefined)?.toMillis() ?? 0
              : 0;
            const baseTime = Math.max(Date.now(), existingExpiry);
            const planExpiresAt = new Date(baseTime + thirtyDaysMs);

            transaction.set(
              userRef,
              {
                plan: validPlan,
                planExpiresAt: admin.firestore.Timestamp.fromDate(planExpiresAt)
              },
              { merge: true }
            );
          } else {
            console.error('Webhook Error: payment amount/currency mismatch for subscription', {
              orderId,
              paymentId: payment.id,
              planId,
              paymentAmountPaise,
              paymentCurrency
            });
          }
        }

        return 'processed' as const;
      });

      if (result === 'already_processed') {
        res.status(200).send('OK (already processed)');
        return;
      }
    }

    res.status(200).send('OK');
  } catch (error: any) {
    console.error('Webhook Error:', { message: error?.message, event: req.body?.event });
    res.status(500).send('Internal Server Error');
  }
});
