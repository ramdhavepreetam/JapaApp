import { Community, CommunityMember, ChatMessage, CommunityPost, JapaEntry } from '../types/community';

const KEY_COMMUNITIES = 'japa_v1_communities';
const KEY_MEMBERS = 'japa_v1_members';
const KEY_CHATS = 'japa_v1_chats';
const KEY_POSTS = 'japa_v1_posts';
const KEY_JAPA_QUEUE = 'japa_v1_queue_japa';
const KEY_CHAT_QUEUE = 'japa_v1_queue_chat';

// --- TYPES ---

export interface QueuedJapaEntry extends JapaEntry {
    queuedAt: number; // ms
}

export interface QueuedChatMessage extends Omit<ChatMessage, 'id'> {
    tempId: string;
    queuedAt: number;
}

const safeParse = <T>(raw: string | null, fallback: T): T => {
    if (!raw) return fallback;
    try {
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
};

const getTimestampSeconds = (ts: any): number => {
    if (!ts) return 0;
    if (typeof ts.toMillis === 'function') return ts.toMillis() / 1000;
    if (typeof ts.seconds === 'number') return ts.seconds;
    return 0;
};

// --- STORE IMPLEMENTATION ---

export const localStore = {

    // --- Communities ---

    cacheCommunities: (communities: Community[]) => {
        try {
            localStorage.setItem(KEY_COMMUNITIES, JSON.stringify(communities));
        } catch (e) { console.warn("Quota exceeded for local cache", e); }
    },

    getCommunities: (): Community[] => {
        const stored = localStorage.getItem(KEY_COMMUNITIES);
        if (stored) {
            const parsed = safeParse<Community[] | null>(stored, null);
            if (Array.isArray(parsed)) return parsed;
        }

        return [{
            id: 'mock_comm_1',
            name: 'Global Peace (Offline Demo)',
            description: 'A dedicated space for world peace chanting. (You are offline)',
            creatorId: 'mock_admin',
            createdAt: { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 } as any,
            isPrivate: false,
            requiresApproval: false,
            membersCount: 120,
            totalMalas: 5000,
            totalMantras: 540000,
            tags: ['peace', 'global']
        }];
    },

    getCommunity: (id: string): Community | null => {
        const list = localStore.getCommunities();
        return list.find(c => c.id === id) || null;
    },

    createCommunity: (comm: Community) => {
        const list = localStore.getCommunities();
        list.push(comm);
        localStorage.setItem(KEY_COMMUNITIES, JSON.stringify(list));
    },

    // --- Members ---

    joinCommunity: (member: CommunityMember, options?: { skipCountIncrement?: boolean }) => {
        const members = safeParse<CommunityMember[]>(localStorage.getItem(KEY_MEMBERS), []);
        const idx = members.findIndex(m => m.communityId === member.communityId && m.uid === member.uid);
        let isNewMember = false;
        if (idx >= 0) {
            members[idx] = member;
        } else {
            members.push(member);
            isNewMember = true;
        }
        localStorage.setItem(KEY_MEMBERS, JSON.stringify(members));

        if (isNewMember && !options?.skipCountIncrement) {
            const comms = localStore.getCommunities();
            const comm = comms.find(c => c.id === member.communityId);
            if (comm) {
                comm.membersCount++;
                localStorage.setItem(KEY_COMMUNITIES, JSON.stringify(comms));
            }
        }
    },

    getMember: (communityId: string, uid: string): CommunityMember | null => {
        const members = safeParse<CommunityMember[]>(localStorage.getItem(KEY_MEMBERS), []);
        return members.find(m => m.communityId === communityId && m.uid === uid) || null;
    },

    getMyCommunities: (uid: string): CommunityMember[] => {
        const members = safeParse<CommunityMember[]>(localStorage.getItem(KEY_MEMBERS), []);
        return members.filter(m => m.uid === uid && m.status === 'active');
    },

    // --- Chat ---

    getChatMessages: (communityId: string): ChatMessage[] => {
        const allMessages = safeParse<ChatMessage[]>(localStorage.getItem(KEY_CHATS), []);
        return allMessages
            .filter(m => m.communityId === communityId)
            .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));
    },

    addChatMessage: (msg: ChatMessage) => {
        const allMessages = safeParse<ChatMessage[]>(localStorage.getItem(KEY_CHATS), []);
        allMessages.push(msg);
        localStorage.setItem(KEY_CHATS, JSON.stringify(allMessages));
    },

    // --- Posts ---

    getPosts: (communityId: string): CommunityPost[] => {
        const posts = safeParse<CommunityPost[]>(localStorage.getItem(KEY_POSTS), []);
        return posts
            .filter(p => p.communityId === communityId && !p.isDeleted)
            .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));
    },

    addPost: (post: CommunityPost) => {
        const posts = safeParse<CommunityPost[]>(localStorage.getItem(KEY_POSTS), []);
        posts.push(post);
        localStorage.setItem(KEY_POSTS, JSON.stringify(posts));
    },

    // --- QUEUES ---

    queueJapaEntry: (entry: JapaEntry) => {
        const comms = localStore.getCommunities();
        const comm = comms.find(c => c.id === entry.communityId);
        if (comm) {
            comm.totalMalas += entry.malas;
            comm.totalMantras += entry.mantras;
            localStorage.setItem(KEY_COMMUNITIES, JSON.stringify(comms));
        }

        const mem = localStore.getMember(entry.communityId, entry.userId);
        if (mem) {
            mem.totalMalas += entry.malas;
            mem.totalMantras += entry.mantras;
            const members = safeParse<CommunityMember[]>(localStorage.getItem(KEY_MEMBERS), []);
            const idx = members.findIndex(m => m.communityId === entry.communityId && m.uid === entry.userId);
            if (idx >= 0) {
                members[idx] = mem;
                localStorage.setItem(KEY_MEMBERS, JSON.stringify(members));
            }
        }

        const queue = safeParse<QueuedJapaEntry[]>(localStorage.getItem(KEY_JAPA_QUEUE), []);
        if (queue.find(q => q.id === entry.id)) return;

        queue.push({ ...entry, queuedAt: Date.now() });
        localStorage.setItem(KEY_JAPA_QUEUE, JSON.stringify(queue));
    },

    queueChatMessage: (msg: Omit<ChatMessage, 'id'>, tempId: string) => {
        const fullMsg: ChatMessage = {
            id: tempId,
            ...msg
        };
        localStore.addChatMessage(fullMsg);

        const queue = safeParse<QueuedChatMessage[]>(localStorage.getItem(KEY_CHAT_QUEUE), []);
        queue.push({ ...msg, tempId, queuedAt: Date.now() });
        localStorage.setItem(KEY_CHAT_QUEUE, JSON.stringify(queue));
    },

    getJapaQueue: (): QueuedJapaEntry[] => {
        return safeParse<QueuedJapaEntry[]>(localStorage.getItem(KEY_JAPA_QUEUE), []);
    },

    getChatQueue: (): QueuedChatMessage[] => {
        return safeParse<QueuedChatMessage[]>(localStorage.getItem(KEY_CHAT_QUEUE), []);
    },

    clearJapaQueueItem: (id: string) => {
        const queue = localStore.getJapaQueue();
        const newQueue = queue.filter(q => q.id !== id);
        localStorage.setItem(KEY_JAPA_QUEUE, JSON.stringify(newQueue));
    },

    clearChatQueueItem: (tempId: string) => {
        const queue = localStore.getChatQueue();
        const newQueue = queue.filter(q => q.tempId !== tempId);
        localStorage.setItem(KEY_CHAT_QUEUE, JSON.stringify(newQueue));
    },

    clearAllQueues: () => {
        localStorage.removeItem(KEY_JAPA_QUEUE);
        localStorage.removeItem(KEY_CHAT_QUEUE);
    }
};
