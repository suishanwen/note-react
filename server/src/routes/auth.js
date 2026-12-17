import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import config from '../config.js';
import { auth, signAdminToken, setAuthCookie, clearAuthCookie } from '../middleware/auth.js';

const router = Router();

// 登录限流：单 IP 15 分钟最多 10 次，防管理员密码暴力破解
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: '尝试过于频繁，请 15 分钟后再试' }
});

// POST /api/auth/login — 校验管理员密码，签发 30 天 JWT 并写入 HttpOnly Cookie
router.post('/login', loginLimiter, (req, res) => {
  const { password } = req.body || {};
  if (!password || password !== config.auth.adminPassword) {
    console.warn('AuthRoute#login 密码校验失败');
    return res.status(401).json({ message: '密码错误' });
  }
  const token = signAdminToken();
  setAuthCookie(req, res, token);
  res.json({ token });
});

// GET /api/auth/session — 校验当前会话（支持仅凭 HttpOnly Cookie 恢复登录态并顺延 30 天）
router.get('/session', (req, res) => {
  if (req.user?.role !== 'admin') {
    return res.json({ authed: false });
  }
  const token = res.locals.refreshedToken || signAdminToken();
  if (!res.locals.refreshedToken) {
    setAuthCookie(req, res, token);
    res.setHeader('X-Refreshed-Token', token);
  }
  res.json({ authed: true, token });
});

// POST /api/auth/refresh — 主动续期当前有效会话（页面从后台回到前台时调用）
router.post('/refresh', auth, (req, res) => {
  const token = res.locals.refreshedToken || signAdminToken();
  if (!res.locals.refreshedToken) {
    setAuthCookie(req, res, token);
    res.setHeader('X-Refreshed-Token', token);
  }
  res.json({ token });
});

// POST /api/auth/logout — 清除 HttpOnly Cookie
router.post('/logout', (req, res) => {
  clearAuthCookie(req, res);
  res.status(204).end();
});

export default router;
