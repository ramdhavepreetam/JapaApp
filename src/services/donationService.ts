import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, auth } from '../lib/firebase';

const functions = getFunctions(app);
const RAZORPAY_SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

let razorpayScriptPromise: Promise<void> | null = null;

const ensureRazorpayLoaded = (): Promise<void> => {
  if (typeof window !== 'undefined' && (window as any).Razorpay) {
    return Promise.resolve();
  }
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment.'));
  }
  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector(`script[src="${RAZORPAY_SCRIPT_SRC}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => {
          razorpayScriptPromise = null;
          reject(new Error('Failed to load Razorpay Checkout SDK.'));
        }, { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = RAZORPAY_SCRIPT_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        razorpayScriptPromise = null;
        reject(new Error('Failed to load Razorpay Checkout SDK.'));
      };
      document.head.appendChild(script);
    });
  }
  return razorpayScriptPromise;
};

export interface CheckoutOptions {
  amount: number; // in paise (e.g., 19900 for ₹199)
  isSubscription?: boolean;
  planId?: string; // Optional for subscriptions
  onSuccess?: (response: any) => void;
  onError?: (error: any) => void;
  onDismiss?: () => void;
}

export const donationService = {
  createOrder: async (options: CheckoutOptions): Promise<void> => {
    if (!navigator.onLine) {
      throw new Error('Offline: Payment flows require live connection.');
    }

    if (!auth.currentUser) {
      throw new Error('You must be logged in to complete this action.');
    }

    const amountPaise = Math.round(options.amount);

    try {
      // 0. Ensure Razorpay Checkout script is loaded BEFORE creating a server order
      await ensureRazorpayLoaded();

      // 1. Call Cloud Function to create Razorpay Order
      const createRazorpayOrder = httpsCallable(functions, 'createRazorpayOrder');
      const { data } = await createRazorpayOrder({
        amount: amountPaise,
        isSubscription: options.isSubscription,
        planId: options.planId
      });

      const orderData = data as any;

      if (!orderData || !orderData.id) {
        throw new Error('Invalid order response from server');
      }

      // 2. Open Razorpay Checkout via Client SDK
      const rzpOptions = {
        key: import.meta.env.VITE_RAZORPAY_KEY_ID || '',
        amount: orderData.amount,
        currency: orderData.currency,
        name: 'DoJapa',
        description: options.isSubscription ? 'Subscription Upgrade' : 'Spiritual Contribution',
        order_id: orderData.id,
        handler: function (response: any) {
          if (options.onSuccess) {
            options.onSuccess(response);
          }
        },
        modal: {
          ondismiss: function () {
            if (options.onDismiss) {
              options.onDismiss();
            }
          }
        },
        prefill: {
          name: auth.currentUser.displayName || '',
          email: auth.currentUser.email || '',
        },
        theme: {
          color: '#F59E0B'
        }
      };

      const rzp = new (window as any).Razorpay(rzpOptions);
      rzp.on('payment.failed', function (response: any) {
        if (options.onError) {
          options.onError(response.error);
        }
      });
      rzp.open();

    } catch (error) {
      console.error('Donation Service Error:', error);
      if (options.onError) {
        options.onError(error);
      } else {
        throw error;
      }
    }
  }
};
