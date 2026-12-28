import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';

if (!admin.apps.length) {
    admin.initializeApp();
}

/**
 * Triggered when a new Firebase Auth user is created.
 * Creates the Firestore user profile document server-side,
 * preventing race conditions and unauthorized writes from the client.
 */
export const onUserCreated = functions.auth.user().onCreate(async (user) => {
    // Skip anonymous guest sessions (e.g., QR pledge visitors) so they do not
    // pollute the users collection or admin user counts.
    if (!user.email && (!user.providerData || user.providerData.length === 0)) {
        return;
    }

    const db = admin.firestore();
    const userRef = db.doc(`users/${user.uid}`);
    const snap = await userRef.get();
    if (snap.exists) {
        // Backfill joinedAt if an existing doc was created without it
        if (!snap.data()?.joinedAt) {
            await userRef.set({
                joinedAt: snap.data()?.createdAt || admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        }
        return;
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    await userRef.set({
        uid: user.uid,
        displayName: user.displayName || 'Devotee',
        email: user.email || '',
        photoURL: user.photoURL || '',
        role: 'user',
        status: 'active',
        plan: 'free',
        createdAt: now,
        joinedAt: now,
        stats: {
            totalMalas: 0,
            totalMantras: 0,
            streakDays: 0,
            longestStreak: 0,
            lastChantDate: null,
        }
    });
});

// Re-export existing payment functions
export { createRazorpayOrder, razorpayWebhook } from './razorpayWebhook';
