import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { openDatabase } from './db.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '127.0.0.1';
const dbFile = process.env.DB_FILE || fileURLToPath(new URL('../data/app.db', import.meta.url));
const staticDir = fileURLToPath(new URL('../../code', import.meta.url));

const templatesDir = process.env.TEMPLATES_DIR || fileURLToPath(new URL('../../examples', import.meta.url));
const trustProxy = Number(process.env.TRUST_PROXY) || false;

createApp(openDatabase(dbFile), { staticDir, templatesDir, trustProxy }).listen(port, host, (err) => {
  if (err) {
    console.error(`Не вдалося запустити сервер: ${err.message}`);
    process.exit(1);
  }
  console.log(`Кімната 3D: http://localhost:${port}`);
});
