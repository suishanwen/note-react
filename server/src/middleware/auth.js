import jwt from 'jsonwebtoken';
import config from '../config.js';

const COOKIE_NAME = 'note_token';
const ONE_DAY_SEC = 24 * 60 * 60;

function getExpiresSec() {
  return config.auth.jwtExpiresDays * ONE_DAY_SEC;
}

function cookieOptions(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(req.secure),
    path: '/'
  };
}

// 从 Cookie 头提取指定字段，避免引入额外 cookie-parser 依赖
function readCookie(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return '';
}

// 签发 30 天管理员 JWT
export function signAdminToken() {
  return jwt.sign({ role: 'admin' }, config.auth.jwtSecret, {
    expiresIn: getExpiresSec()
  });
}

// 写入 HttpOnly Cookie：与 JWT 同周期，避免 iOS Safari 7 天清理 localStorage 导致掉登录
export function setAuthCookie(req, res, token) {
  res.cookie(COOKIE_NAME, token, {
    ...cookieOptions(req),
    maxAge: getExpiresSec() * 1000
  });
}

export function clearAuthCookie(req, res) {
  res.clearCookie(COOKIE_NAME, cookieOptions(req));
}

// 依次校验 Authorization Bearer 与 HttpOnly Cookie，返回有效管理员 payload
function verifyRequestToken(req) {
  const header = req.headers['authorization'] || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const cookie = readCookie(req, COOKIE_NAME);
  const hasToken = Boolean(bearer || cookie);

  for (const token of [bearer, cookie]) {
    if (!token) continue;
    try {
      const payload = jwt.verify(token, config.auth.jwtSecret);
      if (payload?.role === 'admin') {
        return { payload, hasToken, hasCookie: Boolean(cookie) };
      }
    } catch {
      // 忽略无效或过期 token，继续尝试下一个来源
    }
  }
  return { payload: null, hasToken, hasCookie: Boolean(cookie) };
}

// 滑动续期中间件（挂载在 /api 下）：有效期内任意访问自动顺延 30 天
export function slidingSession(req, res, next) {
  if (req.path === '/auth/login' || req.path === '/auth/logout') {
    return next();
  }
  const { payload, hasToken, hasCookie } = verifyRequestToken(req);
  if (payload) {
    req.user = payload;
    const nowSec = Math.floor(Date.now() / 1000);
    // 距上次签发超过 1 秒或尚无 Cookie 时顺延，确保每次访问都刷新为完整 30 天
    if (!payload.iat || nowSec > payload.iat || !hasCookie) {
      const refreshed = signAdminToken();
      setAuthCookie(req, res, refreshed);
      res.setHeader('X-Refreshed-Token', refreshed);
      res.locals.refreshedToken = refreshed;
    }
  } else if (hasToken) {
    // 携带了失效/过期凭证：清理无效 Cookie 并通知前端同步登出状态
    if (hasCookie) clearAuthCookie(req, res);
    res.setHeader('X-Auth-Expired', '1');
  }
  next();
}

// 强制管理员登录，失败返回 401
export function auth(req, res, next) {
  const payload = req.user || verifyRequestToken(req).payload;
  if (!payload || payload.role !== 'admin') {
    return res.status(401).json({ message: '未授权，请先登录' });
  }
  req.user = payload;
  next();
}

// 标记是否有权查看加密笔记：仅管理员登录可见，不拦截请求
export function canViewEncrypted(req, res, next) {
  const payload = req.user || verifyRequestToken(req).payload;
  req.isAdmin = payload?.role === 'admin';
  req.canViewEncrypted = req.isAdmin;
  next();
}
