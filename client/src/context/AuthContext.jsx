import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { authApi, setUnauthorizedHandler } from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    try {
      const response = await authApi.getMe();
      const fetchedUser = response.data && response.data.user ? response.data.user : null;
      setUser(fetchedUser);
      return fetchedUser;
    } catch (err) {
      if (err && (err.status === 401 || err.status === 403)) {
        setUser(null);
        return null;
      }
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    setUnauthorizedHandler(() => {
      if (active) setUser(null);
    });

    (async () => {
      try {
        await refreshProfile();
      } finally {
        if (active) setAuthLoading(false);
      }
    })();

    return () => {
      active = false;
      setUnauthorizedHandler(null);
    };
  }, [refreshProfile]);

  const login = useCallback(async (credentials) => {
    const response = await authApi.login(credentials);
    const loggedInUser = response.data && response.data.user ? response.data.user : null;
    setUser(loggedInUser);
    return loggedInUser;
  }, []);

  const register = useCallback(async (payload) => {
    const response = await authApi.register(payload);
    const registeredUser = response.data && response.data.user ? response.data.user : null;
    setUser(registeredUser);
    return registeredUser;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const updateProfile = useCallback(async (updates) => {
    const response = await authApi.updateMe(updates);
    const updatedUser = response.data && response.data.user ? response.data.user : null;
    if (updatedUser) {
      setUser(updatedUser);
    }
    return updatedUser;
  }, []);

  const value = useMemo(
    () => ({
      user,
      authLoading,
      login,
      register,
      logout,
      refreshProfile,
      updateProfile,
    }),
    [user, authLoading, login, register, logout, refreshProfile, updateProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
