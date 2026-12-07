import express from 'express';
import { createAuth } from './auth.js';
import { createProjectsRouter } from './projects.js';
import { createTemplatesRouter } from './templates.js';

// Rejects state-changing requests coming from another origin (including other localhost ports).
function sameOriginOnly(req, res, next) {
  const { origin, host } = req.headers;
  if (req.method === 'GET' || req.method === 'HEAD' || !origin) return next();
  if (URL.canParse(origin) && new URL(origin).host === host) return next();
  res.status(403).json({ error: 'Запит з іншого джерела відхилено' });
}

export function createApp(db, { staticDir, templatesDir, trustProxy = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy (TRUST_PROXY=1) req.ip and req.secure come from its headers.
  if (trustProxy) app.set('trust proxy', trustProxy);
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
    });
    next();
  });

  const auth = createAuth(db);
  app.use('/api', sameOriginOnly, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/auth', auth.router);
  app.use('/api/projects', createProjectsRouter(db, auth.requireUser));
  app.use('/api/templates', createTemplatesRouter(templatesDir));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Не знайдено' }));

  if (staticDir) {
    app.use(express.static(staticDir, {
      setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
    }));
  }

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Проєкт завеликий (понад 15 МБ)' });
    }
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: 'Некоректний запит' });
    }
    console.error(err);
    res.status(500).json({ error: 'Помилка сервера' });
  });

  return app;
}
