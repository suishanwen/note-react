import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import {
  getToken,
  setToken,
  clearToken,
  subscribeAuth,
  getTokenAgeMs,
  TOKEN_KEY
} from './api/client';
import { fetchSession, refreshSession, logout } from './api/notes';

// 页面从后台切回前台时，距上次签发超过 10 分钟即主动续期，确保长期不刷新页面也能顺延 30 天
const REFRESH_ON_VISIBLE_MS = 10 * 60 * 1000;

interface AuthContextValue {
  isAuthed: boolean;
  checking: boolean;
  signIn: (token: string) => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAuthed, setIsAuthed] = useState(() => !!getToken());
  // localStorage 无有效 token 时，向服务端确认是否存在未过期的 HttpOnly Cookie（兼容 Safari 7 天清理本地存储）
  const [checking, setChecking] = useState(() => !getToken());

  useEffect(() => {
    const unsubscribe = subscribeAuth((authed) => {
      setIsAuthed(authed);
    });

    const onStorage = (e: StorageEvent) => {
      if (e.key === TOKEN_KEY) {
        setIsAuthed(!!getToken());
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // 首次加载时若本地无 token，尝试用 HttpOnly Cookie 恢复会话并顺延 30 天
  useEffect(() => {
    if (!checking) return;
    let active = true;
    fetchSession()
      .catch(() => {
        // 网络异常时保持未登录，不阻塞页面
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [checking]);

  // 页面从后台恢复可见（含 iOS Safari bfcache 恢复）时，顺延有效会话或同步过期态
  useEffect(() => {
    if (!isAuthed) return;
    const renewIfNeeded = () => {
      if (document.visibilityState === 'hidden') return;
      const token = getToken();
      if (!token) {
        setIsAuthed(false);
        return;
      }
      if (getTokenAgeMs(token) >= REFRESH_ON_VISIBLE_MS) {
        refreshSession().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', renewIfNeeded);
    window.addEventListener('pageshow', renewIfNeeded);
    return () => {
      document.removeEventListener('visibilitychange', renewIfNeeded);
      window.removeEventListener('pageshow', renewIfNeeded);
    };
  }, [isAuthed]);

  const signIn = useCallback((token: string) => {
    setToken(token);
    setChecking(false);
  }, []);

  const signOut = useCallback(() => {
    clearToken();
    logout().catch(() => {});
  }, []);

  return (
    <AuthContext.Provider value={{ isAuthed, checking, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return ctx;
}
