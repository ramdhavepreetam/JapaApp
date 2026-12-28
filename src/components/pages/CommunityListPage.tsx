import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Box,
    Typography,
    Tab,
    Tabs,
    InputAdornment,
    TextField,
    Card,
    Button,
    Chip,
    CircularProgress,
    Fab,
    Stack
} from '@mui/material';
import { Search, Plus, Users, Shield, Globe2, Ticket } from 'lucide-react';
import {
    Dialog, DialogTitle, DialogContent, DialogActions
} from '@mui/material';
import { motion, AnimatePresence } from 'framer-motion';
import { communityService } from '../../services/communityService';
import { notificationService } from '../../services/notificationService';
import { useAuth } from '../../contexts/AuthContext';
import { Community } from '../../types/community';

interface CommunityListPageProps {
    onNavigate: (view: any, communityId?: string) => void;
}

export const CommunityListPage: React.FC<CommunityListPageProps> = ({ onNavigate }) => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [tab, setTab] = useState(0);
    const [search, setSearch] = useState('');

    // Invite Dialog State
    const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
    const [inviteCode, setInviteCode] = useState('');
    const [joining, setJoining] = useState(false);

    const [myCommunities, setMyCommunities] = useState<Community[]>([]);
    const [unreadMap, setUnreadMap] = useState<Record<string, boolean>>({});
    const [discoverCommunities, setDiscoverCommunities] = useState<Community[]>([]);
    const [loading, setLoading] = useState(true);

    // Load user communities and initial discovery list on mount / user change
    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setLoading(true);
            try {
                if (user) {
                    const members = await communityService.getMyCommunities(user.uid);
                    const details = await Promise.all(
                        members.map(m => communityService.getCommunity(m.communityId))
                    );
                    if (cancelled) return;
                    setMyCommunities(details.filter(c => c !== null) as Community[]);

                    // Check for unread announcements
                    const newUnreadMap: Record<string, boolean> = {};
                    await Promise.all(members.map(async (m) => {
                        const latestTime = await notificationService.getLatestAnnouncementTime(m.communityId);
                        if (latestTime && typeof latestTime.toMillis === 'function') {
                            const lastRead = m.lastReadAnnouncementsAt;
                            const lastReadMs = typeof lastRead?.toMillis === 'function'
                                ? lastRead.toMillis()
                                : (typeof (lastRead as any)?.seconds === 'number' ? (lastRead as any).seconds * 1000 : 0);
                            if (!lastRead || latestTime.toMillis() > lastReadMs) {
                                newUnreadMap[m.communityId] = true;
                            }
                        }
                    }));
                    if (!cancelled) setUnreadMap(newUnreadMap);
                } else {
                    setMyCommunities([]);
                    setUnreadMap({});
                }

                const result = await communityService.discoverCommunities(20);
                if (!cancelled) setDiscoverCommunities(result.communities);
            } catch (e) {
                console.error("Failed to load communities", e);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [user]);

    // Debounced Search Effect (with cancellation guard)
    useEffect(() => {
        const trimmed = search.trim();
        let cancelled = false;

        if (!trimmed) {
            communityService.discoverCommunities(20)
                .then(result => {
                    if (!cancelled) setDiscoverCommunities(result.communities);
                })
                .catch(e => console.error("Discover reload failed", e));
            return () => { cancelled = true; };
        }

        const timer = setTimeout(async () => {
            if (tab === 1) setLoading(true);
            try {
                const results = await communityService.searchCommunities(trimmed);
                if (!cancelled) setDiscoverCommunities(results);
            } catch (e) {
                console.error("Search failed", e);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 400);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [search, tab]);

    const handleCreate = () => {
        onNavigate('community-create');
    };


    const handleJoinWithCode = async () => {
        if (!inviteCode.trim()) return;

        if (!user) {
            alert("Please sign in to join a community.");
            return;
        }

        setJoining(true);
        try {
            await communityService.joinWithInviteCode(inviteCode.trim(), {
                uid: user.uid,
                displayName: user.displayName || 'User',
                photoURL: user.photoURL || ''
            });
            setInviteDialogOpen(false);
            setInviteCode('');
            // Reload user communities
            const members = await communityService.getMyCommunities(user.uid);
            const details = await Promise.all(
                members.map(m => communityService.getCommunity(m.communityId))
            );
            setMyCommunities(details.filter(c => c !== null) as Community[]);
            setTab(0); // Go to My Communities
        } catch (e: any) {
            alert(e.message || "Failed to join");
        } finally {
            setJoining(false);
        }
    };

    // Client-side filter for My Communities only
    const filteredMy = myCommunities.filter(c =>
        c.name.toLowerCase().includes(search.toLowerCase())
    );

    // Discover list is now driven by server state (discoverCommunities) directly
    const displayedDiscover = discoverCommunities;

    return (
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
            {/* Header */}
            <Box sx={{ p: 2, bgcolor: 'background.paper', position: 'sticky', top: 0, zIndex: 10, boxShadow: 1 }}>

                <Typography variant="h5" fontWeight="bold" gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1, flexGrow: 1 }}>
                    <Users className="text-orange-600" /> {t('communities.title')}
                </Typography>
                <Button
                    size="small"
                    startIcon={<Ticket size={16} />}
                    onClick={() => setInviteDialogOpen(true)}
                    sx={{ position: 'absolute', right: 68, top: 16 }}
                >
                    {t('communities.haveCode')}
                </Button>

                <TextField
                    fullWidth
                    placeholder={t('communities.searchPlaceholder')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    size="small"
                    InputProps={{
                        startAdornment: <InputAdornment position="start"><Search size={18} /></InputAdornment>,
                        sx: { borderRadius: 4, bgcolor: 'background.default' }
                    }}
                />

                <Tabs
                    value={tab}
                    onChange={(_, v) => setTab(v)}
                    variant="fullWidth"
                    sx={{ mt: 2, borderBottom: 1, borderColor: 'divider' }}
                >
                    <Tab label={t('communities.myTab')} />
                    <Tab label={t('communities.discoverTab')} />
                </Tabs>
            </Box>

            {/* Content */}
            <Box sx={{ flex: 1, overflowY: 'auto', p: 2, position: 'relative' }}>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', mt: 4 }}>
                        <CircularProgress />
                    </Box>
                ) : (
                    <AnimatePresence mode="wait">
                        <motion.div
                            key={tab}
                            initial={{ opacity: 0, x: tab === 0 ? -20 : 20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: tab === 0 ? 20 : -20 }}
                            transition={{ duration: 0.2 }}
                        >
                            <Stack spacing={2}>
                                {(tab === 0 ? filteredMy : displayedDiscover).map(community => (
                                    <CommunityCard
                                        key={community.id}
                                        community={community}
                                        onClick={() => onNavigate('community-home', community.id)}
                                        isJoined={tab === 0 || myCommunities.some(m => m.id === community.id)}
                                        hasUnread={unreadMap[community.id] || false}
                                    />
                                ))}

                                {tab === 0 && filteredMy.length === 0 && (
                                    <Box sx={{ width: '100%', textAlign: 'center', mt: 4, opacity: 0.7 }}>
                                        <Users size={48} style={{ marginBottom: 16 }} />
                                        <Typography>{t('communities.noJoined')}</Typography>
                                        <Button onClick={() => setTab(1)} sx={{ mt: 1 }}>{t('communities.discoverHeading')}</Button>
                                    </Box>
                                )}
                            </Stack>
                        </motion.div>
                    </AnimatePresence>
                )}
            </Box>

            {/* Floating Action Button */}
            {user && (
                <Fab
                    color="primary"
                    sx={{ position: 'absolute', bottom: 24, right: 24 }}
                    onClick={handleCreate}
                >
                    <Plus />
                </Fab>
            )}

            {/* Invite Code Dialog */}
            <Dialog open={inviteDialogOpen} onClose={() => setInviteDialogOpen(false)}>
                <DialogTitle>{t('communities.joinWithCode')}</DialogTitle>
                <DialogContent>
                    <TextField
                        autoFocus
                        margin="dense"
                        label={t('communities.joinWithCode')}
                        fullWidth
                        variant="outlined"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                        inputProps={{ maxLength: 10, style: { fontFamily: 'monospace', letterSpacing: 4, textAlign: 'center' } }}
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setInviteDialogOpen(false)}>{t('communities.cancel')}</Button>
                    <Button onClick={handleJoinWithCode} variant="contained" disabled={joining || inviteCode.length < 3}>
                        {joining ? t('communities.joining') : t('communities.join')}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
};

const CommunityCard: React.FC<{ community: Community, onClick: () => void, isJoined: boolean, hasUnread?: boolean }> = ({ community, onClick, isJoined, hasUnread }) => {
    const { t } = useTranslation();
    return (
        <Card
            onClick={onClick}
            elevation={1}
            sx={{
                display: 'flex',
                borderRadius: 3,
                overflow: 'hidden',
                cursor: 'pointer',
                transition: 'transform 0.1s',
                '&:active': { transform: 'scale(0.98)' }
            }}
        >
            <Box
                sx={{
                    width: 80,
                    bgcolor: 'primary.light',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'primary.dark',
                    position: 'relative'
                }}
            >
                {hasUnread && (
                    <Box sx={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        width: 10,
                        height: 10,
                        bgcolor: 'error.main',
                        borderRadius: '50%',
                        zIndex: 2,
                        border: '2px solid white'
                    }} />
                )}
                {community.imageUrl ? (
                    <img src={community.imageUrl} alt={community.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                    <Globe2 size={32} />
                )}
            </Box>
            <Box sx={{ flex: 1, p: 2, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <Typography variant="subtitle1" fontWeight="bold" noWrap>
                    {community.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ mb: 1 }}>
                    {community.membersCount} {t('communities.members')} · {community.totalMalas} {t('communities.malas')}
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.5 }}>
                    {community.isPrivate && (
                        <Chip icon={<Shield size={12} />} label={t('communities.private')} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.65rem' }} />
                    )}
                    {isJoined && (
                        <Chip label={t('communities.joined')} size="small" color="secondary" sx={{ height: 20, fontSize: '0.65rem' }} />
                    )}
                </Box>
            </Box>
        </Card>
    );
};
