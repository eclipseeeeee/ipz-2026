// Генерує sections/07_appendices.tex із точних фрагментів вихідного коду: node make_appendices.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../..').replaceAll('\\', '/');
const read = (file) => readFileSync(`${repo}/${file}`, 'utf8').replace(/\r\n/g, '\n').split('\n');

// Фрагмент від рядка, що починається з `from`, до рядка перед `to` (або до кінця файла).
function excerpt(file, from, to) {
  const lines = read(file);
  const start = from ? lines.findIndex((l) => l.startsWith(from)) : 0;
  if (start < 0) throw new Error(`${file}: немає «${from}»`);
  let end = to ? lines.findIndex((l, i) => i > start && l.startsWith(to)) : lines.length;
  if (end < 0) throw new Error(`${file}: немає «${to}»`);
  while (end > start && !lines[end - 1].trim()) end -= 1;
  const body = lines.slice(start, end).join('\n');
  if (body.includes('\\end{code}')) throw new Error('фрагмент містить \\end{code}');
  console.log(file, start + 1, end, end - start);
  return `\\begin{code}[firstnumber=${start + 1}]\n${body}\n\\end{code}\n`;
}

const tex = (name) => name.replaceAll('_', '\\_');
const part = (file, from, to, note = '') => `\\codefile{${tex(file)}}${note ? ` (${note})` : ''}\n${excerpt(file, from, to)}`;

const out = [
  '% Фрагменти скопійовано з вихідного коду; номери рядків відповідають файлам проєкту.',
  '\\appendixpage{app:auth}{Автентифікація та сеанси на сервері}',
  part('server/src/auth.js', 'export async function hashPassword', 'function readToken', 'хешування та перевірка пароля'),
  part('server/src/auth.js', 'export function createAuth', null, 'маршрути автентифікації'),
  '\\appendixpage{app:lines}{Розрахунок ліній електромережі}',
  part('code/js/lines.js'),
  '\\appendixpage{app:algorithms}{Алгоритми трасування та розкрою}',
  part('code/app.js', '// Orthogonal route for one leg', '// Point-list of a wire', 'ортогональна ділянка маршруту'),
  part('code/js/drywall.js', '// Main entry', '  // Pieces fully inside an opening', 'основні проходи планувальника'),
].join('\n');

writeFileSync(`${repo}/report/src/sections/07_appendices.tex`, `${out}\n`);
