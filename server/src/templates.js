import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import express from 'express';
import { isProjectData, summarize } from './projects.js';

// Templates are the *.json files of one folder, read once at start-up. A request can only
// pick one of the loaded entries, so no user input ever reaches the file system.
function loadTemplates(dir) {
  const templates = new Map();
  let files;
  try {
    files = readdirSync(dir).filter((file) => file.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'uk'));
  } catch {
    return templates;
  }
  for (const file of files) {
    try {
      const data = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      if (!isProjectData(data)) continue;
      const id = basename(file, '.json');
      templates.set(id, { id, data, summary: summarize(data) });
    } catch (err) {
      console.error(`Шаблон ${file} пропущено: ${err.message}`);
    }
  }
  return templates;
}

// Public and read-only: templates are available without signing in.
export function createTemplatesRouter(dir) {
  const templates = dir ? loadTemplates(dir) : new Map();
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json({
      templates: [...templates.values()].map(({ id, summary }) => ({ id, name: id, ...summary })),
    });
  });

  router.get('/:id', (req, res) => {
    const template = templates.get(req.params.id);
    if (!template) return res.status(404).json({ error: 'Шаблон не знайдено' });
    res.json({ template: { id: template.id, name: template.id, data: template.data } });
  });

  return router;
}
