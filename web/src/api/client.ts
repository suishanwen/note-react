export const TOKEN_KEY = 'note_token';

type AuthListener = (authed: boolean) => void;
const authListeners = new Set<AuthListener>();
// 单调递增版本号：防止登出/重新登录后，飞行中的旧请求响应把登录态覆盖回去
let authGeneration = 0;

export function subscribeAuth(listener: AuthListener): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

function notifyAuth(authed: boolean): void {
  authListeners.forEach((fn) => fn(authed));
}

function decodeJwtPayload(token: string): { iat?: number; exp?: number } | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string): boolean {
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number') return true;
  return payload.exp * 1000 <= Date.now();
}

export function getTokenAgeMs(token: string): number {
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.iat !== 'number') return Infinity;
  return Math.max(0, Date.now() - payload.iat * 1000);
}

export function getToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  if (isTokenExpired(token)) {
    clearToken();
    return null;
  }
  return token;
}

export function setToken(token: string): void {
  authGeneration += 1;
  localStorage.setItem(TOKEN_KEY, token);
  notifyAuth(true);
}

export function clearToken(): void {
  authGeneration += 1;
  localStorage.removeItem(TOKEN_KEY);
  notifyAuth(false);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// 统一请求封装：自动附带 JWT 与同源 Cookie；自动接收服务端顺延的新 token，失效时清除登录态
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getToken();
  const gen = authGeneration;
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...options,
    headers
  });

  if (gen === authGeneration) {
    const refreshed = res.headers.get('X-Refreshed-Token');
    if (refreshed) {
      setToken(refreshed);
    } else if (res.status === 401 || res.headers.get('X-Auth-Expired') === '1') {
      if (localStorage.getItem(TOKEN_KEY)) {
        clearToken();
      }
    }
  }

  if (!res.ok) {
    let message = '请求失败';
    try {
      const data = await res.json();
      message = data.message || message;
    } catch {
      // 忽略解析错误，使用默认提示
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
