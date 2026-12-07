import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { notificationApi } from '../services/api';
import { useAuth } from './AuthContext';

const NotificationContext = createContext(null);

export function NotificationProvider({ children }) {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationError, setNotificationError] = useState(null);

  const refreshNotifications = useCallback(
    async (deviceId) => {
      if (!user) {
        setNotifications([]);
        setUnreadCount(0);
        setNotificationError(null);
        return [];
      }

      setNotificationsLoading(true);
      setNotificationError(null);
      try {
        const response = await notificationApi.list(deviceId);
        const list = Array.isArray(
          response.data && response.data.notifications
        )
          ? response.data.notifications
          : [];
        const count =
          typeof (response.data && response.data.unreadCount) === 'number'
            ? response.data.unreadCount
            : list.filter((n) => !n.read).length;

        setNotifications(list);
        setUnreadCount(count);
        return list;
      } catch (err) {
        setNotificationError(
          (err && err.message) || 'Failed to load notifications'
        );
        return [];
      } finally {
        setNotificationsLoading(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (user) {
      refreshNotifications();
    } else {
      setNotifications([]);
      setUnreadCount(0);
      setNotificationError(null);
      setNotificationsLoading(false);
    }
  }, [user, refreshNotifications]);

  const markRead = useCallback(async (notificationId) => {
    const response = await notificationApi.markRead(notificationId);
    const updated = response.data && response.data.notification;
    let wasUnread = false;

    setNotifications((prev) =>
      prev.map((item) => {
        if (item._id === notificationId) {
          wasUnread = !item.read;
          return updated ? { ...item, ...updated, read: true } : { ...item, read: true };
        }
        return item;
      })
    );

    if (wasUnread) {
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }
    return updated;
  }, []);

  const markAllRead = useCallback(async () => {
    await notificationApi.markAllRead();
    setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
    setUnreadCount(0);
  }, []);

  const value = useMemo(
    () => ({
      notifications,
      unreadCount,
      notificationsLoading,
      notificationError,
      refreshNotifications,
      markRead,
      markAllRead,
    }),
    [
      notifications,
      unreadCount,
      notificationsLoading,
      notificationError,
      refreshNotifications,
      markRead,
      markAllRead,
    ]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error(
      'useNotifications must be used within a NotificationProvider'
    );
  }
  return ctx;
}
