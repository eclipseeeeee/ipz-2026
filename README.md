# Кімната 3D

Вебзастосунок для автоматизованого розрахунку та моделювання внутрішньобудинкової електромережі
і звіт з передкваліфікаційної практики до нього.

| Каталог | Вміст |
| --- | --- |
| [`code/`](code/README.md) | Застосунок (JavaScript, Three.js, без збірки) |
| `server/` | Сервер: Node.js, Express, SQLite (облікові записи та проєкти) |
| [`docs/src/`](docs/src/README.md) | Звіт у LaTeX (XeLaTeX) |

Швидкий запуск (потрібен Node.js 24 або новіший):

```bash
cd server
npm install
npm start
```

Після цього відкрийте http://localhost:3000. У Windows достатньо запустити
`code/start-server.bat`.

База даних створюється автоматично у `server/data/app.db`. Тести сервера:
`npm test`.

Забутий пароль можна задати заново: `npm run reset-password -- user@example.com`
(у каталозі `server/`).
