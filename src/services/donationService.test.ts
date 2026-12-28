import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { donationService } from './donationService';
import { auth } from '../lib/firebase';
import * as functions from 'firebase/functions';

// Mock Firebase Auth
vi.mock('../lib/firebase', () => ({
  auth: { currentUser: null },
  app: {},
  db: {}
}));

// Mock Firebase Functions
vi.mock('firebase/functions', () => ({
  getFunctions: vi.fn(),
  httpsCallable: vi.fn()
}));

describe('donationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    (auth as any).currentUser = null;
    delete (window as any).Razorpay;
  });

  it('throws an error if offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    await expect(donationService.createOrder({ amount: 100 }))
      .rejects.toThrow('Offline: Payment flows require live connection.');
  });

  it('throws an error if user is not authenticated', async () => {
    await expect(donationService.createOrder({ amount: 100 }))
      .rejects.toThrow('You must be logged in to complete this action.');
  });

  it('calls httpsCallable and opens Razorpay checkout on pass', async () => {
    (auth as any).currentUser = { uid: 'user123', email: 'test@example.com', displayName: 'Test User' };

    const mockHttpsCallable = vi.fn().mockResolvedValue({
      data: { id: 'order_123', amount: 10000, currency: 'INR' }
    });
    vi.spyOn(functions, 'httpsCallable').mockReturnValue(mockHttpsCallable as any);

    const mockRazorpayOpen = vi.fn();
    const mockRazorpayOn = vi.fn();
    const mockRazorpayConstructor = vi.fn(function () {
      return {
        open: mockRazorpayOpen,
        on: mockRazorpayOn
      };
    });
    (window as any).Razorpay = mockRazorpayConstructor;

    await donationService.createOrder({ amount: 100 });

    expect(mockHttpsCallable).toHaveBeenCalledWith({
      amount: 100,
      isSubscription: undefined,
      planId: undefined
    });
    expect(mockRazorpayConstructor).toHaveBeenCalled();
    expect(mockRazorpayOpen).toHaveBeenCalled();
  });
});
