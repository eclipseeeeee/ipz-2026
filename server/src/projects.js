import { randomUUID } from 'node:crypto';
import express from 'express';

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

export const isProjectData = (data) => isObject(data) && isObject(data.room) && Array.isArray(data.doors);

function cleanName(name) {
  const text = typeof name === 'string' ? name.trim() : '';
  return text.length >= 1 && text.length <= 100 ? text : null;
}

// What the project list needs to draw a card, without sending the whole project.
export function summarize(data) {
  const rooms = (Array.isArray(data.rooms) ? data.rooms : [])
    .slice(0, 100)
    .map((room) => ({
      x: Number(room?.x) || 0,
      z: Number(room?.z) || 0,
      width: Number(room?.width) || 0,
      length: Number(room?.length) || 0,
    }))
    .filter((room) => room.width > 0 && room.length > 0);
  return { rooms, elementCount: Array.isArray(data.elements) ? data.elements.length : 0 };
}

const toListItem = (row) => ({
  id: row.id,
  name: row.name,
  updatedAt: row.updated_at,
  ...JSON.parse(row.summary),
});

export function createProjectsRouter(db, requireUser) {
  const router = express.Router();
  // Authentication runs first, so anonymous requests never get a large body parsed.
  router.use(requireUser);
  router.use(express.json({ limit: '15mb' }));

  const findOwned = (req) => db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  const notFound = (res) => res.status(404).json({ error: 'Проєкт не знайдено' });

  router.get('/', (req, res) => {
    const rows = db.prepare(`
      SELECT id, name, summary, updated_at FROM projects
      WHERE user_id = ? ORDER BY updated_at DESC
    `).all(req.user.id);
    res.json({ projects: rows.map(toListItem) });
  });

  router.post('/', (req, res) => {
    const name = cleanName(req.body?.name);
    const data = req.body?.data;
    if (!name) return res.status(400).json({ error: 'Назва має містити від 1 до 100 символів' });
    if (!isProjectData(data)) return res.status(400).json({ error: 'Невірний формат проєкту' });
    const id = randomUUID();
    const now = Date.now();
    const summary = summarize(data);
    db.prepare(`
      INSERT INTO projects (id, user_id, name, data, summary, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, name, JSON.stringify(data), JSON.stringify(summary), now, now);
    res.status(201).json({ project: { id, name, updatedAt: now, ...summary } });
  });

  router.get('/:id', (req, res) => {
    const row = findOwned(req);
    if (!row) return notFound(res);
    res.json({ project: { ...toListItem(row), data: JSON.parse(row.data) } });
  });

  router.put('/:id', (req, res) => {
    const row = findOwned(req);
    if (!row) return notFound(res);
    const { name: newName, data } = req.body ?? {};
    const name = newName === undefined ? row.name : cleanName(newName);
    if (!name) return res.status(400).json({ error: 'Назва має містити від 1 до 100 символів' });
    if (data !== undefined && !isProjectData(data)) {
      return res.status(400).json({ error: 'Невірний формат проєкту' });
    }
    const json = data === undefined ? row.data : JSON.stringify(data);
    const summary = data === undefined ? row.summary : JSON.stringify(summarize(data));
    const now = Date.now();
    db.prepare('UPDATE projects SET name = ?, data = ?, summary = ?, updated_at = ? WHERE id = ?')
      .run(name, json, summary, now, row.id);
    res.json({ project: { id: row.id, name, updatedAt: now, ...JSON.parse(summary) } });
  });

  router.delete('/:id', (req, res) => {
    const result = db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?')
      .run(req.params.id, req.user.id);
    if (!result.changes) return notFound(res);
    res.status(204).end();
  });

  return router;
}
