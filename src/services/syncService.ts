import { localStore } from './localStore';
import { communityJapaApi } from './communityJapaService';
import { communityChatApi } from './communityChatService'; // We need to check if this export works, I added it.
import { resetFallbackState } from './resilience'; // To reset mock mode if we successfully sync
import { track } from '../lib/analytics';

// Exponential backoff retry — emits 'sync:failed' after exhausting all attempts
async function retrySync(fn: () => Promise<void>, attempts = 3): Promise<void> {
    for (let i = 0; i < attempts; i++) {
        try {
            await fn();
            return;
        } catch (e) {
            if (i === attempts - 1) {
                track.syncFailed();
                window.dispatchEvent(new CustomEvent('sync:failed'));
                throw e;
            }
            await new Promise(r => setTimeout(r, 1000 * Math.pow(2, i)));
        }
    }
}

export const syncService = {

    isSyncing: false,

    syncAll: async () => {
        if (syncService.isSyncing) return;
        if (!navigator.onLine) return; // Basic check

        // Clear the sticky fallback flag before each sync attempt so calls
        // go to Firestore rather than staying in localStorage.
        resetFallbackState();

        syncService.isSyncing = true;
        console.log("Starting Sync...");

        try {
            await retrySync(() => syncService.syncJapaEntries());
            await retrySync(() => syncService.syncChatMessages());

            // If we successfully synced, it suggests we are online.
            // We can optionally attempt to reset the generic fallback state.
            resetFallbackState();

        } catch (e) {
            console.error("Sync failed after retries:", e);
        } finally {
            syncService.isSyncing = false;
        }
    },

    syncJapaEntries: async () => {
        const queue = localStore.getJapaQueue();
        if (queue.length === 0) return;

        console.log(`Syncing ${queue.length} Japa entries...`);

        let firstTransientError: unknown = null;

        // Process sequentially to be safe
        for (const entry of queue) {
            // Skip mock-only community entries that can never exist in Firestore
            if (entry.communityId?.startsWith('mock_')) {
                localStore.clearJapaQueueItem(entry.id);
                continue;
            }
            try {
                await communityJapaApi.submitJapaEntry(entry.communityId, entry);
                localStore.clearJapaQueueItem(entry.id);
            } catch (e: any) {
                console.error(`Failed to sync Japa Entry ${entry.id}`, e);
                if (e?.code === 'permission-denied' || e?.code === 'invalid-argument') {
                    // Permanent error: drop so it doesn't poison future syncs forever
                    localStore.clearJapaQueueItem(entry.id);
                } else if (!firstTransientError) {
                    firstTransientError = e;
                }
            }
        }

        if (firstTransientError) {
            throw firstTransientError;
        }
    },

    syncChatMessages: async () => {
        const queue = localStore.getChatQueue();
        if (queue.length === 0) return;

        console.log(`Syncing ${queue.length} Chat messages...`);

        let firstTransientError: unknown = null;

        for (const item of queue) {
            if (item.communityId?.startsWith('mock_')) {
                localStore.clearChatQueueItem(item.tempId);
                continue;
            }
            try {
                const sender = {
                    uid: item.senderId,
                    displayName: item.senderName,
                    photoURL: item.senderPhotoURL || ''
                };

                await communityChatApi.sendMessage(
                    item.communityId,
                    item.content,
                    sender,
                    item.clientId,
                    item.replyToId
                );

                localStore.clearChatQueueItem(item.tempId);
            } catch (e: any) {
                console.error(`Failed to sync Chat Message ${item.tempId}`, e);
                if (e?.code === 'permission-denied' || e?.code === 'invalid-argument') {
                    localStore.clearChatQueueItem(item.tempId);
                } else if (!firstTransientError) {
                    firstTransientError = e;
                }
            }
        }

        if (firstTransientError) {
            throw firstTransientError;
        }
    }
};

// Listen for Online event
if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
        console.log("App is Online. Triggering Sync.");
        syncService.syncAll();
    });

    // Initial sync on load (with small delay to ensure auth etc is ready?)
    setTimeout(() => {
        syncService.syncAll();
    }, 5000);
}
