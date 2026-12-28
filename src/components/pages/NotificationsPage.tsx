import React, { useEffect, useState } from 'react';
import { Box, Typography, List, ListItemText, ListItemAvatar, Avatar, IconButton, AppBar, Toolbar, CircularProgress, ListItemButton } from '@mui/material';
import { ArrowLeft, Bell, MessageCircle, UserPlus, Info } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { notificationService } from '../../services/notificationService';
import { Notification } from '../../types/community';

import { communityService } from '../../services/communityService';

interface NotificationsPageProps {
    onBack: () => void;
    onNavigate: (view: any, params?: any) => void;
    onRead?: () => void;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({ onBack, onNavigate, onRead }) => {
    const { user } = useAuth();
    const [notifications, setNotifications] = useState<Notification[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            if (!user) {
                setNotifications([]);
                setLoading(false);
                return;
            }
            setLoading(true);
            try {
                const myComms = await communityService.getMyCommunities(user.uid);
                const commIds = myComms.map(c => c.communityId);
                const items = await notificationService.listAnnouncements(commIds, 20, user.uid);
                if (!cancelled) setNotifications(items);
            } catch (e) {
                console.error("Failed to load announcements", e);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [user]);

    const handleClick = async (notification: Notification) => {
        if (!user) return;
        if (!notification.read) {
            if (notification.type === 'announcement' && notification.data?.communityId) {
                const cid = notification.data.communityId;
                setNotifications(prev =>
                    prev.map(n => n.data?.communityId === cid ? { ...n, read: true } : n)
                );
                await notificationService.markAnnouncementsRead(cid, user.uid);
            } else {
                setNotifications(prev => prev.map(n => n.id === notification.id ? { ...n, read: true } : n));
                await notificationService.markRead(user.uid, notification.id);
            }
            onRead?.();
        }
        if (notification.data?.communityId) {
            onNavigate('community-home', notification.data.communityId);
        }
    };

    const getIcon = (type: string) => {
        switch (type) {
            case 'join_request': return <UserPlus size={20} />;
            case 'reply': return <MessageCircle size={20} />;
            case 'announcement': return <Info size={20} />;
            default: return <Bell size={20} />;
        }
    };

    return (
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
            <AppBar position="sticky" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
                <Toolbar>
                    <IconButton edge="start" onClick={onBack} sx={{ mr: 2 }}>
                        <ArrowLeft />
                    </IconButton>
                    <Typography variant="h6">Notifications</Typography>
                </Toolbar>
            </AppBar>

            <Box sx={{ flex: 1, overflowY: 'auto' }}>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                        <CircularProgress />
                    </Box>
                ) : notifications.length === 0 ? (
                    <Box sx={{ textAlign: 'center', p: 4, opacity: 0.6 }}>
                        <Typography>No notifications yet.</Typography>
                    </Box>
                ) : (
                    <List>
                        {notifications.map((n) => (
                            <ListItemButton
                                key={n.id}
                                onClick={() => handleClick(n)}
                                sx={{
                                    bgcolor: n.read ? 'transparent' : 'action.hover',
                                    borderBottom: '1px solid',
                                    borderColor: 'divider'
                                }}
                            >
                                <ListItemAvatar>
                                    <Avatar sx={{ bgcolor: n.read ? 'grey.300' : 'primary.light', color: n.read ? 'grey.600' : 'primary.main' }}>
                                        {getIcon(n.type)}
                                    </Avatar>
                                </ListItemAvatar>
                                <ListItemText
                                    primary={n.title}
                                    secondary={n.body}
                                    primaryTypographyProps={{ fontWeight: n.read ? 'normal' : 'bold' }}
                                />
                            </ListItemButton>
                        ))}
                    </List>
                )}
            </Box>
        </Box>
    );
};
