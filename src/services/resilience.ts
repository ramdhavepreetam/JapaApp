export const shouldFallback = (error: any): boolean => {
    if (!error) return false;
    const msg = error.message || '';
    const code = error.code || '';

    return (
        msg === "FIREBASE_TIMEOUT" ||
        msg.includes("offline") ||
        code === 'unavailable' ||
        // NOTE: permission-denied is intentionally excluded — it is a real rules/auth
        // error that must surface to the user, not silently fall into offline mode.
        code === 'deadline-exceeded'
    );
};

export const withTimeout = <T>(promise: Promise<T>, ms: number = 12000): Promise<T> => {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<T>((_, reject) => {
        timerId = setTimeout(() => reject(new Error("FIREBASE_TIMEOUT")), ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timerId !== undefined) clearTimeout(timerId);
    });
};

const FALLBACK_COOLDOWN_MS = 30000;
let USE_MOCK_FALLBACK = false;
let FALLBACK_ACTIVATED_AT = 0;

export const resetFallbackState = () => {
    USE_MOCK_FALLBACK = false;
    FALLBACK_ACTIVATED_AT = 0;
};

export const isFallbackMode = () => {
    if (!USE_MOCK_FALLBACK) return false;
    // Allow automatic recovery after cooldown if the browser reports online,
    // so a single transient timeout doesn't trap the user offline for the entire session.
    const isBrowserOnline = typeof navigator === 'undefined' || navigator.onLine;
    if (isBrowserOnline && Date.now() - FALLBACK_ACTIVATED_AT >= FALLBACK_COOLDOWN_MS) {
        USE_MOCK_FALLBACK = false;
        FALLBACK_ACTIVATED_AT = 0;
        return false;
    }
    return true;
};

// Reset sticky fallback flag whenever the device reconnects so the next
// Firestore call gets a real attempt instead of going straight to localStorage.
if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
        resetFallbackState();
    });
}

export const runWithFallback = async <T>(
    primaryFn: () => Promise<T>,
    fallbackFn: () => Promise<T>,
    contextString: string
): Promise<T> => {
    // If we already decided the backend is unreachable, skip straight to mock
    if (isFallbackMode()) {
        console.log(`[Offline/Demo] ${contextString}`);
        return fallbackFn();
    }

    try {
        // Try the primary function with a timeout
        return await withTimeout(primaryFn());
    } catch (error: any) {
        if (shouldFallback(error)) {
            console.warn(`Backend failed (${contextString}) - Switching to Offline Mode:`, error);
            USE_MOCK_FALLBACK = true;
            FALLBACK_ACTIVATED_AT = Date.now();
            return fallbackFn();
        }
        // If it's a validation error or something else, rethrow
        throw error;
    }
};
