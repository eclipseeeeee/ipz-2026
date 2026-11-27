// Sets a new password for a local account: npm run reset-password -- user@example.com
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './auth.js';
import { openDatabase } from './db.js';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const email = (process.argv[2] || '').trim().toLowerCase();
if (!email) fail('Вкажіть пошту: npm run reset-password -- user@example.com');

const db = openDatabase(process.env.DB_FILE || fileURLToPath(new URL('../data/app.db', import.meta.url)));
const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
if (!user) fail(`Користувача ${email} не знайдено`);

// Typed characters are not echoed.
let muted = false;
const output = new Writable({
  write(chunk, encoding, done) {
    if (!muted) process.stdout.write(chunk, encoding);
    done();
  },
});
const prompt = createInterface({ input: process.stdin, output, terminal: true });
const answer = prompt.question('Новий пароль (від 8 символів, не відображається): ');
muted = true;
const password = await answer;
prompt.close();
process.stdout.write('\n');
if (password.length < 8 || password.length > 128) fail('Пароль має містити від 8 до 128 символів');

db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
console.log(`Пароль для ${email} змінено.`);
