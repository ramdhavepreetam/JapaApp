import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Box, TextField, IconButton, Typography,
    Paper, Button
} from '@mui/material';
import { Send, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { communityChatService } from '../../services/communityChatService';
import { ChatMessage, UserRole } from '../../types/community';
import { format } from 'date-fns';

interface CommunityChatTabProps {
    communityId: string;
    currentUserRole?: UserRole;
}

export const CommunityChatTab: React.FC<CommunityChatTabProps> = ({ communityId, currentUserRole }) => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
    const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
    const [inputText, setInputText] = useState('');
    const [sending, setSending] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [hasMore, setHasMore] = useState(true);
    const lastSentRef = useRef<number>(0);
    const prevNewestIdRef = useRef<string | null>(null);
    const MAX_CHARS = 500;
    const RATE_LIMIT_MS = 3000;

    // Combine older paginated messages + live window without duplicates
    const liveIds = new Set(liveMessages.map(m => m.id));
    const messages = [
        ...olderMessages.filter(m => !liveIds.has(m.id)),
        ...liveMessages
    ];

    // Initial Subscribe (Last 50)
    useEffect(() => {
        setOlderMessages([]);
        setHasMore(true);
        prevNewestIdRef.current = null;
        const unsub = communityChatService.subscribeToChat(communityId, 50, (newMessages) => {
            setLiveMessages([...newMessages].reverse());
        });
        return () => unsub();
    }, [communityId]);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    // Only auto-scroll when a newer message arrives at the bottom (not when loading older pages)
    const newestId = liveMessages.length > 0 ? liveMessages[liveMessages.length - 1].id : null;
    useEffect(() => {
        if (newestId && newestId !== prevNewestIdRef.current) {
            prevNewestIdRef.current = newestId;
            scrollToBottom();
        }
    }, [newestId]);

    const handleSend = async () => {
        if (!inputText.trim() || !user) return;
        if (inputText.length > MAX_CHARS) return;
        const now = Date.now();
        if (now - lastSentRef.current < RATE_LIMIT_MS) return;
        setSending(true);
        try {
            const clientId = `client_${user.uid}_${Date.now()}`;
            await communityChatService.sendMessage(
                communityId,
                inputText,
                { uid: user.uid, displayName: user.displayName || 'User', photoURL: user.photoURL || '' },
                clientId
            );
            lastSentRef.current = Date.now();
            setInputText('');
        } catch (e) {
            console.error("Failed to send", e);
        } finally {
            setSending(false);
        }
    };

    const handleLoadMore = async () => {
        if (messages.length === 0 || loadingMore) return;
        setLoadingMore(true);
        const oldestMsg = messages[0];

        try {
            const res = await communityChatService.loadMoreMessages(communityId, oldestMsg.id, 20);
            if (res.messages.length > 0) {
                if (res.messages.length < 20) setHasMore(false);
                const fetchedOlder = [...res.messages].reverse();
                setOlderMessages(prev => {
                    const existing = new Set(prev.map(m => m.id));
                    return [...fetchedOlder.filter(m => !existing.has(m.id)), ...prev];
                });
            } else {
                setHasMore(false);
            }
        } catch (e) {
            console.error("Failed to load older messages", e);
        } finally {
            setLoadingMore(false);
        }
    };

    const handleDelete = async (msgId: string) => {
        if (!user) return;
        if (confirm(t('chat.deleteConfirm'))) {
            try {
                await communityChatService.softDeleteMessage(communityId, msgId, user.uid);
            } catch (e) {
                console.error("Failed to delete message", e);
            }
        }
    };

    const isAdmin = currentUserRole === 'admin' || currentUserRole === 'owner';

    return (
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
            <Box sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column' }}>
                {hasMore && messages.length >= 50 && (
                    <Button
                        onClick={handleLoadMore}
                        disabled={loadingMore}
                        size="small"
                        sx={{ alignSelf: 'center', mb: 2 }}
                    >
                        {loadingMore ? t('chat.loading') : t('chat.loadOlder')}
                    </Button>
                )}

                {messages.map((msg, index) => {
                    const isMe = msg.senderId === user?.uid;
                    const showHeader = index === 0 || messages[index - 1].senderId !== msg.senderId;

                    return (
                        <Box
                            key={msg.id}
                            sx={{
                                alignSelf: isMe ? 'flex-end' : 'flex-start',
                                maxWidth: '75%',
                                mb: 1
                            }}
                        >
                            {showHeader && !isMe && (
                                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                                    {msg.senderName}
                                </Typography>
                            )}
                            <Paper
                                elevation={1}
                                sx={{
                                    p: 1.5,
                                    bgcolor: isMe ? 'primary.main' : 'background.paper',
                                    color: isMe ? 'primary.contrastText' : 'text.primary',
                                    borderRadius: 2,
                                    borderTopRightRadius: isMe ? 0 : 2,
                                    borderTopLeftRadius: !isMe ? 0 : 2,
                                    position: 'relative'
                                }}
                            >
                                <Typography variant="body2">{msg.isDeleted ? <i>{t('chat.deleted')}</i> : msg.content}</Typography>
                                <Typography variant="caption" sx={{ display: 'block', textAlign: 'right', mt: 0.5, opacity: 0.7, fontSize: '0.65rem' }}>
                                    {typeof msg.createdAt?.toDate === 'function'
                                        ? format(msg.createdAt.toDate(), 'HH:mm')
                                        : typeof (msg.createdAt as any)?.seconds === 'number'
                                            ? format(new Date((msg.createdAt as any).seconds * 1000), 'HH:mm')
                                            : 'Pending'}
                                </Typography>

                                {(isMe || isAdmin) && !msg.isDeleted && (
                                    <IconButton
                                        size="small"
                                        sx={{
                                            position: 'absolute', top: -10, right: -10,
                                            bgcolor: 'background.paper', boxShadow: 1,
                                            width: 22, height: 22,
                                            opacity: 0.35,
                                            '&:hover': { opacity: 1, bgcolor: 'error.50' }
                                        }}
                                        onClick={() => handleDelete(msg.id)}
                                    >
                                        <Trash2 size={12} color="red" />
                                    </IconButton>
                                )}
                            </Paper>
                        </Box>
                    );
                })}
                <div ref={messagesEndRef} />
            </Box>

            <Box sx={{ p: 1.5, bgcolor: 'background.paper', display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box sx={{ flex: 1, position: 'relative' }}>
                    <TextField
                        fullWidth
                        size="small"
                        placeholder={!user ? t('chat.signInPrompt') : t('chat.placeholder')}
                        value={inputText}
                        onChange={(e) => setInputText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleSend();
                            }
                        }}
                        sx={{ bgcolor: 'action.hover', borderRadius: 1 }}
                        InputProps={{ sx: { borderRadius: 4 } }}
                        disabled={!user || sending}
                        error={inputText.length > MAX_CHARS}
                    />
                    {inputText.length > MAX_CHARS * 0.8 && (
                        <Typography
                            variant="caption"
                            sx={{
                                position: 'absolute', bottom: -18, right: 4,
                                color: inputText.length > MAX_CHARS ? 'error.main' : 'text.secondary',
                                fontSize: '0.65rem'
                            }}
                        >
                            {inputText.length}/{MAX_CHARS}
                        </Typography>
                    )}
                </Box>
                <IconButton
                    color="primary"
                    disabled={!user || !inputText.trim() || sending || inputText.length > MAX_CHARS}
                    onClick={handleSend}
                >
                    <Send />
                </IconButton>
            </Box>
        </Box>
    );
};
