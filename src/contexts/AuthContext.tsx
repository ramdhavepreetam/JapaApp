import React, { createContext, useContext, useEffect, useState } from 'react';
import {
    User, GoogleAuthProvider,
    signInWithPopup,
    signOut, onAuthStateChanged
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { AuthUser } from '../types/auth';


interface AuthContextType {
    user: User | null;
    authUser: AuthUser | null;
    loading: boolean;
    signInWithGoogle: () => Promise<void>;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const normalizePlan = (plan: unknown): 'free' | 'pro' | 'community' => {
    if (typeof plan !== 'string') return 'free';
    const lower = plan.toLowerCase();
    if (lower === 'pro' || lower === 'community') return lower;
    return 'free';
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [authUser, setAuthUser] = useState<AuthUser | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let unsubscribeProfile: (() => void) | null = null;

        const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
            if (unsubscribeProfile) {
                unsubscribeProfile();
                unsubscribeProfile = null;
            }

            setUser(currentUser);
            if (currentUser) {
                const baseAuthUser: AuthUser = {
                    uid: currentUser.uid,
                    displayName: currentUser.displayName,
                    email: currentUser.email,
                    photoURL: currentUser.photoURL,
                    isAnonymous: currentUser.isAnonymous,
                    role: 'user',
                    status: 'active',
                    plan: 'free',
                };
                setAuthUser(baseAuthUser);

                // Skip user doc subscription for anonymous guest sessions (QR pledge visitors)
                if (currentUser.isAnonymous) {
                    setLoading(false);
                    return;
                }

                unsubscribeProfile = onSnapshot(
                    doc(db, 'users', currentUser.uid),
                    (userDoc) => {
                        if (userDoc.exists()) {
                            const data = userDoc.data();
                            setAuthUser({
                                ...baseAuthUser,
                                displayName: data.displayName || currentUser.displayName,
                                email: data.email || currentUser.email,
                                photoURL: data.photoURL || currentUser.photoURL,
                                role: data.role || 'user',
                                status: data.status || 'active',
                                plan: normalizePlan(data.plan),
                            });
                        }
                        setLoading(false);
                    },
                    (error) => {
                        console.error('Failed to subscribe to user document — using Firebase user data', error);
                        setLoading(false);
                    }
                );
            } else {
                setAuthUser(null);
                setLoading(false);
            }
        });

        return () => {
            unsubscribeAuth();
            if (unsubscribeProfile) unsubscribeProfile();
        };
    }, []);

    const signInWithGoogle = async () => {
        const provider = new GoogleAuthProvider();
        // Force the account chooser every time — without this, Google silently
        // reuses the browser's last-used session cookie, so users with multiple
        // Google accounts can never switch during sign-in.
        provider.setCustomParameters({ prompt: 'select_account' });
        try {
            await signInWithPopup(auth, provider);
        } catch (error: any) {
            console.error('Error with Google sign-in', error);
            alert('Login Failed: ' + (error.message || error));
        }
    };

    const logout = async () => {
        try {
            await signOut(auth);
        } catch (error) {
            console.error('Error signing out', error);
        }
    };

    return (
        <AuthContext.Provider value={{ user, authUser, loading, signInWithGoogle, logout }}>
            {!loading && children}
        </AuthContext.Provider>
    );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};
