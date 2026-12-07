import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const COOKIE = 'session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  const candidate = await scryptAsync(password, salt, key.length, SCRYPT);
  return timingSafeEqual(candidate, key);
}

// Only a hash of the session token is stored, so a leaked database can't be replayed.
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

function readToken(req) {
  const pair = (req.headers.cookie || '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`));
  return pair ? pair.slice(COOKIE.length + 1) : null;
}

const cookieOptions = (req) => ({
  httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/',
});

function createLimiter() {
  const attempts = new Map();
  return {
    blocked(key) {
      const entry = attempts.get(key);
      if (entry && entry.resetAt <= Date.now()) attempts.delete(key);
      return (attempts.get(key)?.count ?? 0) >= MAX_ATTEMPTS;
    },
    hit(key) {
      const entry = attempts.get(key) ?? { count: 0, resetAt: Date.now() + WINDOW_MS };
      entry.count += 1;
      attempts.set(key, entry);
    },
    clear(key) { attempts.delete(key); },
  };
}

function readCredentials(body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  return { email, password };
}

export function createAuth(db) {
  const limiter = createLimiter();
  // Unknown e-mails are checked against this so both cases take the same time.
  const dummyHash = hashPassword(randomBytes(16).toString('hex'));

  function currentUser(req) {
    const token = readToken(req);
    if (!token) return null;
    return db.prepare(`
      SELECT users.id, users.email FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ? AND sessions.expires_at > ?
    `).get(hashToken(token), Date.now()) ?? null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Потрібно увійти' });
    req.user = user;
    next();
  }

  function endSession(req) {
    const token = readToken(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }

  function startSession(req, res, userId) {
    endSession(req);
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashToken(token), userId, Date.now() + SESSION_MS);
    res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_MS });
  }

  const router = express.Router();
  router.use(express.json({ limit: '10kb' }));

  router.post('/register', async (req, res) => {
    const { email, password } = readCredentials(req.body);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Вкажіть коректну адресу пошти' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Пароль має містити від 8 до 128 символів' });
    }
    const key = `register|${req.ip}`;
    if (limiter.blocked(key)) {
      return res.status(429).json({ error: 'Забагато спроб. Спробуйте за 15 хвилин' });
    }
    limiter.hit(key);

    const passwordHash = await hashPassword(password);
    const result = db.prepare(`
      INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)
      ON CONFLICT(email) DO NOTHING
    `).run(email, passwordHash, Date.now());
    if (!result.changes) {
      return res.status(409).json({ error: 'Користувач з такою поштою вже існує' });
    }
    startSession(req, res, Number(result.lastInsertRowid));
    res.status(201).json({ user: { email } });
  });

  router.post('/login', async (req, res) => {
    const { email, password } = readCredentials(req.body);
    const key = `login|${req.ip}|${email}`;
    if (limiter.blocked(key)) {
      return res.status(429).json({ error: 'Забагато спроб. Спробуйте за 15 хвилин' });
    }
    // Counted before hashing so parallel requests can't slip past the limit.
    limiter.hit(key);

    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
    const matches = password.length <= 128
      && await verifyPassword(password, user ? user.password_hash : await dummyHash);
    if (!user || !matches) {
      return res.status(401).json({ error: 'Неправильна пошта або пароль' });
    }
    limiter.clear(key);
    startSession(req, res, user.id);
    res.json({ user: { email } });
  });

  router.post('/logout', (req, res) => {
    endSession(req);
    res.clearCookie(COOKIE, cookieOptions(req));
    res.status(204).end();
  });

  router.get('/me', (req, res) => {
    const user = currentUser(req);
    res.json({ user: user ? { email: user.email } : null });
  });

  return { router, requireUser };
}
