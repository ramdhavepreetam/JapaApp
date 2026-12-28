import { db } from '../lib/firebase';
import { doc, getDoc, setDoc, updateDoc, increment, Timestamp, serverTimestamp } from 'firebase/firestore';
import { User } from 'firebase/auth';
import { calculateStreak } from './streakUtils';
import { runWithFallback } from './resilience';
import { storage, getTodayDate } from '../lib/storage';

export interface UserProfile {
    uid: string;
    displayName: string;
    photoURL: string;
    email: string;
    stats: {
        totalMalas: number;
        totalMantras: number;
        streakDays: number;
        longestStreak?: number;
        lastChantDate: string | null; // ISO string YYYY-MM-DD
    };
    joinedAt?: Timestamp;
    createdAt?: Timestamp;
}

// --- Local cache helpers ---
const USER_CACHE_KEY = (uid: string) => `japa_v1_user_${uid}`;

const getCachedProfile = (uid: string): UserProfile | null => {
    try {
        const s = localStorage.getItem(USER_CACHE_KEY(uid));
        return s ? JSON.parse(s) : null;
    } catch { return null; }
};

const setCachedProfile = (uid: string, profile: UserProfile) => {
    try { localStorage.setItem(USER_CACHE_KEY(uid), JSON.stringify(profile)); } catch {}
};

const makeEmptyProfile = (user: User): UserProfile => ({
    uid: user.uid,
    displayName: user.displayName || 'Sadhaka',
    photoURL: user.photoURL || '',
    email: user.email || '',
    stats: { totalMalas: 0, totalMantras: 0, streakDays: 0, lastChantDate: null },
    joinedAt: Timestamp.now()
});

export const userService = {
    // Ensure user document exists in Firestore on first login
    ensureUserExists: async (user: User) => {
        if (!user) return;
        return runWithFallback(
            async () => {
                const userRef = doc(db, 'users', user.uid);
                const userSnap = await getDoc(userRef);
                if (!userSnap.exists()) {
                    const newProfile = makeEmptyProfile(user);
                    await setDoc(userRef, newProfile, { merge: true });
                    setCachedProfile(user.uid, newProfile);
                    return newProfile;
                } else {
                    const profile = userSnap.data() as UserProfile;
                    // Backfill joinedAt if onUserCreated wrote createdAt without joinedAt
                    if (!profile.joinedAt) {
                        const fallbackJoined = profile.createdAt || Timestamp.now();
                        try {
                            await updateDoc(userRef, { joinedAt: fallbackJoined });
                        } catch { /* non-fatal */ }
                        profile.joinedAt = fallbackJoined;
                    }
                    setCachedProfile(user.uid, profile);
                    return profile;
                }
            },
            async () => {
                const cached = getCachedProfile(user.uid);
                if (cached) return cached;
                const profile = makeEmptyProfile(user);
                setCachedProfile(user.uid, profile);
                return profile;
            },
            "Ensure User Exists"
        );
    },

    updateLastLogin: async (uid: string): Promise<void> => {
        try {
            // Deliberate exception to the project-wide runWithFallback rule:
            // this is a fire-and-forget write. Failure is non-fatal and must never
            // block the sign-in flow, so we swallow the error here rather than
            // routing through resilience.ts which would suppress it silently anyway.
            await updateDoc(doc(db, 'users', uid), {
                lastLoginAt: serverTimestamp(),
            });
        } catch (err) {
            console.warn('updateLastLogin failed (non-fatal):', err);
        }
    },

    // Optimized method for when we know the user is new
    createProfile: async (user: User): Promise<UserProfile> => {
        return runWithFallback(
            async () => {
                const userRef = doc(db, 'users', user.uid);
                const newProfile = makeEmptyProfile(user);
                await setDoc(userRef, newProfile, { merge: true });
                setCachedProfile(user.uid, newProfile);
                return newProfile;
            },
            async () => {
                const profile = makeEmptyProfile(user);
                setCachedProfile(user.uid, profile);
                return profile;
            },
            "Create Profile"
        );
    },

    getUserProfile: async (uid: string) => {
        return runWithFallback(
            async () => {
                const userRef = doc(db, 'users', uid);
                const userSnap = await getDoc(userRef);
                if (userSnap.exists()) {
                    const profile = userSnap.data() as UserProfile;
                    setCachedProfile(uid, profile);
                    return profile;
                }
                return null;
            },
            async () => getCachedProfile(uid),
            "Get User Profile"
        );
    },

    // Raw Firestore stats write (used by pendingSync drain so offline failures
    // throw instead of re-enqueueing duplicates).
    updateUserStatsRemote: async (userId: string, malasCompleted: number = 0, countsCompleted: number = 0, rankId?: string) => {
        if (malasCompleted <= 0 && countsCompleted <= 0) return;
        const userRef = doc(db, 'users', userId);
        const userSnap = await getDoc(userRef);

        const resolvedCounts = countsCompleted > 0
            ? countsCompleted
            : Math.max(0, malasCompleted) * 108;
        const safeMalas = Math.max(0, malasCompleted);
        const today = getTodayDate();

        if (!userSnap.exists()) {
            const newProfileStats = {
                totalMalas: safeMalas,
                totalMantras: Math.max(0, resolvedCounts),
                streakDays: 1,
                longestStreak: 1,
                lastChantDate: today,
                ...(rankId ? { rank: rankId } : {}),
            };
            await setDoc(userRef, {
                uid: userId,
                joinedAt: serverTimestamp(),
                stats: newProfileStats,
            }, { merge: true });
            return;
        }

        const data = userSnap.data() as UserProfile;
        const currentStats = data.stats || {
            totalMalas: 0, totalMantras: 0, streakDays: 0, longestStreak: 0, lastChantDate: null
        };

        const newStreak = calculateStreak(currentStats.lastChantDate, currentStats.streakDays || 0);
        const newLongestStreak = Math.max(currentStats.longestStreak || 0, newStreak);

        // Use increment() for cumulative fields — atomic, safe for concurrent updates
        const statsUpdate: Record<string, unknown> = {
            'stats.totalMalas': increment(safeMalas),
            'stats.totalMantras': increment(Math.max(0, resolvedCounts)),
            'stats.streakDays': newStreak,
            'stats.longestStreak': newLongestStreak,
            'stats.lastChantDate': today,
        };
        if (rankId) statsUpdate['stats.rank'] = rankId;
        await updateDoc(userRef, statsUpdate);

        // Update local cache with best-guess values
        setCachedProfile(userId, {
            ...data,
            stats: {
                totalMalas: (currentStats.totalMalas || 0) + safeMalas,
                totalMantras: (currentStats.totalMantras || 0) + Math.max(0, resolvedCounts),
                streakDays: newStreak,
                longestStreak: newLongestStreak,
                lastChantDate: today
            }
        });
    },

    // Uses FieldValue.increment() for totalMalas/totalMantras to avoid race conditions
    updateUserStats: async (userId: string, malasCompleted: number = 0, countsCompleted: number = 0, rankId?: string) => {
        if (malasCompleted <= 0 && countsCompleted <= 0) return;
        return runWithFallback(
            () => userService.updateUserStatsRemote(userId, malasCompleted, countsCompleted, rankId),
            async () => {
                // OFFLINE PATH: update local cache AND enqueue for Firestore sync on reconnect.
                const resolvedCounts = countsCompleted > 0
                    ? countsCompleted
                    : Math.max(0, malasCompleted) * 108;

                const cached = getCachedProfile(userId);
                if (cached) {
                    const currentStats = cached.stats || {
                        totalMalas: 0, totalMantras: 0, streakDays: 0, longestStreak: 0, lastChantDate: null
                    };
                    const newStreak = calculateStreak(currentStats.lastChantDate, currentStats.streakDays || 0);
                    const newLongestStreak = Math.max(currentStats.longestStreak || 0, newStreak);
                    const today = getTodayDate();
                    setCachedProfile(userId, {
                        ...cached,
                        stats: {
                            totalMalas: (currentStats.totalMalas || 0) + Math.max(0, malasCompleted),
                            totalMantras: (currentStats.totalMantras || 0) + Math.max(0, resolvedCounts),
                            streakDays: newStreak,
                            longestStreak: newLongestStreak,
                            lastChantDate: today
                        }
                    });
                }

                // Queue so syncPending() in JapaCounter will write to Firestore on reconnect
                storage.enqueueSync({
                    id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    createdAt: new Date().toISOString(),
                    counts: Math.max(0, resolvedCounts),
                    malas: Math.max(0, malasCompleted),
                    completed: true
                });
            },
            "Update User Stats"
        );
    }
};
