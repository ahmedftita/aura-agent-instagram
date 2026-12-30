import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import api from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [demoMode, setDemoMode] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.data.data.user);
      setDemoMode(Boolean(res.data.data.demoMode));
    } catch {
      setUser(null);
      localStorage.removeItem('aura_access_token');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    const { user: u, token, demoMode: dm } = res.data.data;
    if (token) localStorage.setItem('aura_access_token', token);
    setUser(u);
    setDemoMode(Boolean(dm));
    return u;
  };

  const register = async (payload) => {
    const res = await api.post('/auth/register', payload);
    const { user: u, token, demoMode: dm } = res.data.data;
    if (token) localStorage.setItem('aura_access_token', token);
    setUser(u);
    setDemoMode(Boolean(dm));
    return u;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // ignore
    }
    localStorage.removeItem('aura_access_token');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, setUser, demoMode, loading, login, register, logout, refreshUser: fetchMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
