import React, { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { LanguageToggle } from './LanguageToggle';
import { FeedbackForm } from './FeedbackForm';
import { Box, Typography, Avatar, Paper, Button, CircularProgress } from '@mui/material';
import { Settings, LogOut, Award, Flame, History, MessageSquare } from 'lucide-react';
import { useTheme } from '@mui/material/styles';
import { useAuth } from '../contexts/AuthContext';
import { pledgeService } from '../services/pledgeService';
import { Pledge } from '../types/pledge';
import { userService, UserProfile } from '../services/userService';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { PledgeCard } from './PledgeCard';
import { useCommunity } from '../contexts/CommunityContext';
import { getRankForJaps } from '../lib/ranks';
import { storage } from '../lib/storage';

interface ProfileViewProps {
    onSelectPledge: (pledge: Pledge) => void;
    onNavigateToCommunity: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ onSelectPledge, onNavigateToCommunity }) => {
    const { t } = useTranslation();
    const theme = useTheme();
    const { user, logout, signInWithGoogle } = useAuth();
    const { myPledges, loading: loadingPledges, refresh } = useCommunity();

    const [profile, setProfile] = useState<UserProfile | null>(null);
    const [loading, setLoading] = useState(false);
    const [feedbackOpen, setFeedbackOpen] = useState(false);
    const [pledgeDetails, setPledgeDetails] = useState<Record<string, Pledge>>({});
    const rank = useMemo(() => {
        const effectiveCounts = Math.max(storage.get().totalCounts, profile?.stats?.totalMantras || 0);
        return getRankForJaps(effectiveCounts);
    }, [profile?.stats?.totalMantras]);

    // Fetch real Pledge documents so cards show live global totals, participants, and mantra
    useEffect(() => {
        if (myPledges.length === 0) {
            setPledgeDetails({});
            return;
        }
        let cancelled = false;
        Promise.all(
            myPledges.map(mp =>
                pledgeService.getPledgeById(mp.pledgeId)
                    .then(p => (p ? [mp.pledgeId, p] as const : null))
                    .catch(() => null)
            )
        ).then(entries => {
            if (cancelled) return;
            const map: Record<string, Pledge> = {};
            entries.forEach(e => {
                if (e) map[e[0]] = e[1];
            });
            setPledgeDetails(map);
        });
        return () => { cancelled = true; };
    }, [myPledges]);

    useEffect(() => {
        let unsubscribe: () => void;
        // Future: listen to my pledges real-time?
        // For now, onSnapshot is a bit complex for a query in useEffect without a custom hook, 
        // let's stick to fetch-on-load for pledges or simple real-time if easy.

        const loadProfileListener = async () => {
            if (user) {
                setLoading(true);
                try {
                    // 1. Profile Listener
                    unsubscribe = onSnapshot(doc(db, 'users', user.uid), (docPic) => {
                        setLoading(false);
                        if (docPic.exists()) {
                            setProfile(docPic.data() as UserProfile);
                        } else {
                            // OPTIMIZED: Create profile immediately without reading again
                            userService.createProfile(user)
                                .then(p => setProfile(p))
                                .catch(err => console.error('Failed to create profile', err));
                        }
                    }, (error) => {
                        console.error("Profile listener error", error);
                        setLoading(false);
                    });

                    // 2. My Pledges are now handled by CommunityContext!
                    // We just consume `myPledges` from the hook.

                } catch (error) {
                    console.error("Failed to setup profile listener", error);
                    setLoading(false);
                }
            } else {
                setProfile(null);
            }
        };

        loadProfileListener();

        return () => {
            if (unsubscribe) unsubscribe();
        };
    }, [user]);



    if (!user) {
        return (
            <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', p: 4, textAlign: 'center' }}>
                <Avatar sx={{ width: 80, height: 80, bgcolor: 'primary.light', mb: 3 }}>
                    <Settings size={40} />
                </Avatar>
                <Typography variant="h5" gutterBottom fontWeight="bold">{t('profile.guestMode')}</Typography>
                <Typography variant="body1" color="text.secondary" paragraph>
                    {t('profile.guestSignInPrompt')}
                </Typography>
                <Button
                    variant="contained"
                    size="large"
                    onClick={signInWithGoogle}
                    sx={{ mt: 2, borderRadius: 8, px: 4 }}
                >
                    {t('profile.signInGoogle')}
                </Button>
                <Box sx={{ mt: 3 }}>
                    <LanguageToggle />
                </Box>
            </Box>
        );
    }

    if (loading) {
        return (
            <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
                <CircularProgress />
            </Box>
        );
    }

    return (
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default', overflowY: 'auto' }}>
            {/* Header / Profile Card */}
            <Paper
                elevation={0}
                sx={{
                    p: 4,
                    pb: 6,
                    borderRadius: '0 0 32px 32px',
                    background: `linear-gradient(135deg, ${theme.palette.primary.main} 0%, ${theme.palette.secondary.main} 100%)`,
                    color: 'white',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    position: 'relative',
                    mb: 2
                }}
            >
                <Box sx={{ position: 'relative', mb: 2 }}>
                    {rank.themeKey !== 'default' && (
                        <motion.div
                            animate={{ boxShadow: [`0 0 12px 4px ${rank.auraGlow}`, `0 0 24px 8px ${rank.auraGlow}`, `0 0 12px 4px ${rank.auraGlow}`] }}
                            transition={{ duration: 2.5, repeat: Infinity, ease: 'easeInOut' }}
                            style={{ position: 'absolute', inset: -6, borderRadius: '50%', zIndex: 0 }}
                        />
                    )}
                    <Avatar
                        src={user.photoURL || undefined}
                        sx={{
                            width: 80,
                            height: 80,
                            bgcolor: 'background.paper',
                            color: 'primary.main',
                            fontSize: 32,
                            fontWeight: 'bold',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
                            position: 'relative',
                            zIndex: 1,
                        }}
                    >
                        {user.displayName?.[0] || 'S'}
                    </Avatar>
                </Box>

                <Typography variant="h5" sx={{ fontWeight: 700, fontFamily: '"Playfair Display", serif' }}>
                    {user.displayName || 'Sadhaka'}
                </Typography>
                <Typography variant="caption" sx={{ fontFamily: '"Noto Sans Devanagari", sans-serif', opacity: 0.9, letterSpacing: 2, mb: 0.5 }}>
                    {rank.titleSanskrit} · {rank.titleEn}
                </Typography>
                <Typography variant="caption" sx={{ opacity: 0.8, letterSpacing: 1 }}>
                    {t('profile.memberSince')}{' '}
                    {(() => {
                        const ts = profile?.joinedAt || profile?.createdAt;
                        if (!ts) return '...';
                        const date = typeof (ts as any).toDate === 'function'
                            ? (ts as any).toDate()
                            : typeof (ts as any).seconds === 'number'
                                ? new Date((ts as any).seconds * 1000)
                                : null;
                        return date && !isNaN(date.getTime())
                            ? date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
                            : '...';
                    })()}
                </Typography>

                {/* Stats Row */}
                <Box sx={{ display: 'flex', gap: 2, mt: 3, maxWidth: 400, width: '100%' }}>
                    <Box sx={{ flex: 1, bgcolor: 'rgba(255,255,255,0.1)', p: 2, borderRadius: 3, textAlign: 'center', backdropFilter: 'blur(4px)' }}>
                        <Flame size={20} className="text-gold-400" style={{ marginBottom: 4, color: '#FCD34D' }} />
                        <Typography variant="h4" sx={{ fontWeight: 'bold' }}>{profile?.stats?.streakDays || 0}</Typography>
                        <Typography variant="caption" sx={{ opacity: 0.7 }}>{t('profile.dayStreak')}</Typography>
                    </Box>
                    <Box sx={{ flex: 1, bgcolor: 'rgba(255,255,255,0.1)', p: 2, borderRadius: 3, textAlign: 'center', backdropFilter: 'blur(4px)' }}>
                        <Award size={20} style={{ marginBottom: 4, color: '#FCD34D' }} />
                        <Typography variant="h4" sx={{ fontWeight: 'bold' }}>{profile?.stats?.totalMalas || 0}</Typography>
                        <Typography variant="caption" sx={{ opacity: 0.7 }}>{t('profile.totalMalas')}</Typography>
                    </Box>
                </Box>
            </Paper>

            {/* Active Pledges */}
            <Box sx={{ px: 3, pb: 4 }}>
                <Typography variant="h6" color="primary.dark" sx={{ mb: 2, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
                    <History size={20} /> {t('profile.myPledges')}
                </Typography>

                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {loadingPledges ? (
                        <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
                            <CircularProgress size={24} />
                        </Box>
                    ) : myPledges.length > 0 ? (
                        myPledges.map(mp => {
                            const displayPledge: Pledge = pledgeDetails[mp.pledgeId] || {
                                id: mp.pledgeId,
                                title: mp.pledgeTitle,
                                description: '',
                                targetMalas: mp.pledgeTarget,
                                currentMalas: mp.contributedMalas,
                                participants: 1
                            };

                            const handleLeave = async (pledge: Pledge) => {
                                if (!user) return;
                                try {
                                    await pledgeService.leavePledge(pledge.id, user.uid);
                                    await refresh();
                                } catch (e) {
                                    console.error(e);
                                    alert('Could not leave pledge. Please try again.');
                                }
                            };

                            return (
                                <PledgeCard
                                    key={mp.id}
                                    pledge={displayPledge}
                                    isJoined={true}
                                    onJoin={() => onSelectPledge(displayPledge)}
                                    onLeave={() => handleLeave(displayPledge)}
                                    myContribution={mp.contributedMalas}
                                />
                            );
                        })
                    ) : (
                        <Paper sx={{ p: 3, textAlign: 'center', border: '1px dashed', borderColor: 'divider', bgcolor: 'transparent' }}>
                            <Typography variant="body2" color="text.secondary">
                                {t('profile.noPledges')}
                            </Typography>
                            <Button variant="text" onClick={onNavigateToCommunity} sx={{ mt: 1 }}>
                                {t('profile.exploreCommunity')}
                            </Button>
                        </Paper>
                    )}
                </Box>
            </Box>

            <Box sx={{ p: 3, mt: 'auto', pb: 12 }}>
                {/* Language Toggle */}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                    <Typography variant="body2" color="text.secondary">{t('profile.language')}</Typography>
                    <LanguageToggle />
                </Box>
                <Button
                    variant="outlined"
                    fullWidth
                    startIcon={<MessageSquare size={18} />}
                    onClick={() => setFeedbackOpen(true)}
                    sx={{ borderRadius: 3, textTransform: 'none', mb: 2 }}
                >
                    {t('feedback.sendFeedback')}
                </Button>
                <Button
                    variant="outlined"
                    color="error"
                    fullWidth
                    startIcon={<LogOut size={18} />}
                    onClick={logout}
                    sx={{ borderRadius: 3, textTransform: 'none', borderColor: 'error.main' }}
                >
                    {t('profile.signOut')}
                </Button>
                <FeedbackForm open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

                {import.meta.env.DEV && (
                    <>
                        <Button
                            variant="outlined"
                            color="warning"
                            fullWidth
                            onClick={async () => {
                                if (window.confirm("This will clear all local demo data, queues, and offline caches. Proceed?")) {
                                    localStorage.clear();
                                    try {
                                        const dbs = await window.indexedDB.databases();
                                        dbs.forEach(db => {
                                            if (db.name) window.indexedDB.deleteDatabase(db.name);
                                        });
                                        alert("Data cleared! Reloading...");
                                        window.location.reload();
                                    } catch (e) {
                                        alert("Failed to clear IndexedDB completely, but localStorage is cleared. Reloading...");
                                        window.location.reload();
                                    }
                                }
                            }}
                            sx={{ mt: 2, borderRadius: 3, textTransform: 'none' }}
                        >
                            [DEV] Clear Local Data
                        </Button>
                    </>
                )}
            </Box>
        </Box>
    );
};
