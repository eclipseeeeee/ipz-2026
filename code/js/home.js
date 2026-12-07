// Start page: account, "Мої проєкти" and autosave of the open project.
import { api } from './api.js';
import { planThumbnail } from './thumbnail.js';

const AUTOSAVE_MS = 2000;
const RETRY_MS = 10000;

const byId = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const plural = new Intl.PluralRules('uk-UA');
const count = (n, one, few, many) => `${n} ${{ one, few }[plural.select(n)] || many}`;

function changedLabel(timestamp) {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Змінено сьогодні';
  if (date.toDateString() === yesterday.toDateString()) return 'Змінено вчора';
  const year = date.getFullYear() === today.getFullYear() ? undefined : 'numeric';
  return `Змінено ${date.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year })}`;
}

export function initHome(app) {
  const ui = {
    status: byId('saveStatus'),
    userBtn: byId('userBtn'),
    userDropdown: byId('userDropdown'),
    userEmail: byId('userEmail'),
    loginMenuBtn: byId('loginMenuBtn'),
    logoutBtn: byId('logoutBtn'),
    newBtn: byId('newProjectBtn'),
    importBtn: byId('importBtn'),
    importFile: byId('importFile'),
    currentName: byId('currentName'),
    continueBtn: byId('continueBtn'),
    note: byId('homeNote'),
    noteText: byId('homeNoteText'),
    noteLoginBtn: byId('homeLoginBtn'),
    grid: byId('projectGrid'),
    templates: byId('templates'),
    templateGrid: byId('templateGrid'),
    dialog: byId('authDialog'),
    form: byId('authForm'),
    title: byId('authTitle'),
    email: byId('authEmail'),
    password: byId('authPassword'),
    error: byId('authError'),
    submit: byId('authSubmit'),
    toggle: byId('authToggle'),
    cancel: byId('authCancel'),
  };

  let user = null;
  let serverOnline = true;
  let projects = [];
  let templates = [];
  // The open project: { id, owner, name, savedJson }; id is null until it is stored on the server.
  let current = null;
  let session = 0; // grows whenever another project replaces the open one
  let saving = null;
  let retryAt = 0;
  let busy = false;
  let registering = false;

  const snapshot = () => JSON.stringify(app.serialize());
  const isDirty = () => !!current && snapshot() !== current.savedJson;

  function setStatus(text, isError = false) {
    ui.status.textContent = text;
    ui.status.classList.toggle('error', isError);
  }

  function setCurrent(doc) {
    current = doc;
    retryAt = 0;
    ui.currentName.textContent = doc ? doc.name : '';
    if (!doc) setStatus('');
    else setStatus(doc.id ? 'Збережено' : 'Не зберігається на сервері');
  }

  // Runs one user action at a time so double clicks can't create duplicates.
  async function exclusive(action) {
    if (busy) return;
    busy = true;
    try {
      await action();
    } catch (err) {
      app.message(err.message);
    } finally {
      busy = false;
    }
  }

  // ---------- Saving ----------
  async function save() {
    const doc = current;
    if (!doc || !doc.id) return true;
    while (saving) await saving;
    if (doc !== current) return true;
    const json = snapshot();
    if (json === doc.savedJson) return true;
    if (!user) return false;

    setStatus('Збереження…');
    saving = api.updateProject(doc.id, { data: JSON.parse(json) })
      .then(() => {
        doc.savedJson = json;
        if (doc === current) setStatus('Збережено');
        return true;
      })
      .catch((err) => {
        retryAt = Date.now() + RETRY_MS;
        if (err.status === 401) sessionExpired();
        if (doc === current) setStatus(`Не збережено: ${err.message}`, true);
        return false;
      })
      .finally(() => { saving = null; });
    return saving;
  }

  async function canLeave() {
    if (!current) return true;
    if (current.id) {
      return (await save())
        || confirm('Не вдалося зберегти зміни на сервері. Продовжити без них?');
    }
    return !isDirty()
      || confirm('Поточний проєкт не збережено. Незбережені зміни буде втрачено. Продовжити?');
  }

  async function storeCurrent() {
    const doc = current;
    const json = snapshot();
    const { project } = await api.createProject(doc.name, JSON.parse(json));
    if (doc !== current) return;
    setCurrent({ id: project.id, owner: user.email, name: project.name, savedJson: json });
  }

  // ---------- Projects ----------
  function nextProjectName() {
    const names = new Set(projects.map((p) => p.name));
    let n = projects.length + 1;
    while (names.has(`Проєкт ${n}`)) n += 1;
    return `Проєкт ${n}`;
  }

  async function adoptOpenProject(name) {
    setCurrent({ id: null, owner: null, name, savedJson: snapshot() });
    if (!user) return;
    const mine = session;
    try {
      await storeCurrent();
      if (mine === session) await refreshList();
    } catch (err) {
      if (err.status === 401) sessionExpired();
      setStatus(`Не збережено: ${err.message}`, true);
    }
  }

  async function createNew() {
    if (!(await canLeave())) return;
    session += 1;
    setCurrent(null);
    app.openBlank();
    app.message('');
    await adoptOpenProject(user ? nextProjectName() : 'Новий проєкт');
  }

  async function importText(text, fileName, handle) {
    const data = JSON.parse(text);
    if (!app.isProjectData(data)) throw new Error('Помилка імпорту: невірний формат файлу');
    if (!(await canLeave())) return;
    session += 1;
    setCurrent(null);
    try {
      app.openData(data, handle);
    } catch (err) {
      app.close();
      throw new Error(`Помилка імпорту: ${err.message}`);
    }
    app.message('Дані успішно імпортовано.', true);
    await adoptOpenProject(fileName.replace(/\.json$/i, '').slice(0, 100) || 'Імпортований проєкт');
  }

  // A template is opened as a new project of its own; the template itself never changes.
  function templateProjectName(base) {
    const names = new Set(projects.map((p) => p.name));
    let name = base;
    for (let n = 2; names.has(name); n += 1) name = `${base} (${n})`;
    return name.slice(0, 100);
  }

  async function useTemplate(template) {
    if (!(await canLeave())) return;
    const { template: loaded } = await api.getTemplate(template.id);
    session += 1;
    setCurrent(null);
    try {
      app.openData(loaded.data, null);
    } catch (err) {
      app.close();
      throw new Error(`Не вдалося відкрити шаблон: ${err.message}`);
    }
    app.message(`Шаблон «${template.name}» відкрито як новий проєкт.`, true);
    await adoptOpenProject(templateProjectName(template.name));
  }

  async function openProject(id) {
    if (current?.id === id) {
      app.showEditor();
      return;
    }
    if (!(await canLeave())) return;
    const { project } = await api.getProject(id);
    session += 1;
    setCurrent(null);
    try {
      app.openData(project.data, null);
    } catch (err) {
      app.close();
      throw new Error(`Не вдалося відкрити проєкт: ${err.message}`);
    }
    app.message('');
    setCurrent({ id, owner: user.email, name: project.name, savedJson: snapshot() });
  }

  async function renameProject(project) {
    const name = prompt('Нова назва проєкту', project.name)?.trim();
    if (!name || name === project.name) return;
    await api.updateProject(project.id, { name });
    if (current?.id === project.id) {
      current.name = name;
      ui.currentName.textContent = name;
    }
    await refreshList();
  }

  async function deleteProject(project) {
    if (!confirm(`Видалити проєкт «${project.name}»? Це незворотно.`)) return;
    if (current?.id === project.id) {
      while (saving) await saving;
    }
    await api.deleteProject(project.id);
    if (current?.id === project.id) {
      session += 1;
      setCurrent(null);
      app.close();
    }
    await refreshList();
  }

  // ---------- Rendering ----------
  function card(project) {
    const item = el('article', 'project-card');

    const open = el('button', 'project-open');
    open.type = 'button';
    const info = el('span', 'project-info');
    info.append(
      el('strong', '', project.name),
      el('span', '', `${count(project.rooms.length, 'кімната', 'кімнати', 'кімнат')} · ${
        count(project.elementCount, 'елемент', 'елементи', 'елементів')}`),
      el('span', '', changedLabel(project.updatedAt)),
    );
    open.append(planThumbnail(project.rooms), info);
    open.addEventListener('click', () => exclusive(() => openProject(project.id)));

    const actions = el('div', 'project-actions');
    const rename = el('button', 'tiny', 'Перейменувати');
    rename.type = 'button';
    rename.addEventListener('click', () => exclusive(() => renameProject(project)));
    const remove = el('button', 'tiny', 'Видалити');
    remove.type = 'button';
    remove.addEventListener('click', () => exclusive(() => deleteProject(project)));
    actions.append(rename, remove);

    item.append(open, actions);
    return item;
  }

  function templateCard(template) {
    const item = el('article', 'template-card');
    const open = el('button', 'template-open');
    open.type = 'button';
    const info = el('span', 'project-info');
    info.append(
      el('strong', '', template.name),
      el('span', '', `${count(template.rooms.length, 'кімната', 'кімнати', 'кімнат')} · ${
        count(template.elementCount, 'елемент', 'елементи', 'елементів')}`),
      el('span', 'template-use', 'Використати як новий проєкт'),
    );
    open.append(planThumbnail(template.rooms), info);
    open.addEventListener('click', () => exclusive(() => useTemplate(template)));
    item.append(open);
    return item;
  }

  function renderTemplates() {
    ui.templates.hidden = !templates.length;
    ui.templateGrid.replaceChildren(...templates.map(templateCard));
  }

  function render() {
    ui.userBtn.classList.toggle('signed-in', !!user);
    ui.userEmail.textContent = user ? user.email : 'Ви працюєте як гість';
    ui.loginMenuBtn.hidden = !!user || !serverOnline;
    ui.logoutBtn.hidden = !user;

    ui.grid.replaceChildren(...(user ? projects.map(card) : []));

    let note = '';
    if (!serverOnline) note = 'Сервер недоступний. Можна працювати як гість і зберігати проєкти у файли.';
    else if (!user) note = 'Увійдіть, щоб зберігати проєкти й бачити їх тут. Без входу їх можна зберігати у файли.';
    else if (!projects.length) note = 'Проєктів ще немає. Створіть новий або імпортуйте файл.';
    ui.note.hidden = !note;
    ui.noteText.textContent = note;
    ui.noteLoginBtn.hidden = !!user || !serverOnline;
  }

  async function refreshList() {
    if (user) {
      try {
        projects = (await api.listProjects()).projects;
      } catch (err) {
        if (err.status === 401) return sessionExpired();
        app.message(err.message);
      }
    } else {
      projects = [];
    }
    render();
  }

  // ---------- Account ----------
  function showAuth(message = '') {
    registering = false;
    updateAuthMode();
    ui.error.textContent = message;
    ui.password.value = '';
    if (!ui.dialog.open) ui.dialog.showModal();
  }

  function updateAuthMode() {
    ui.title.textContent = registering ? 'Реєстрація' : 'Вхід';
    ui.submit.textContent = registering ? 'Зареєструватися' : 'Увійти';
    ui.toggle.textContent = registering ? 'Уже є обліковий запис? Увійти' : 'Немає облікового запису? Зареєструватися';
    ui.password.autocomplete = registering ? 'new-password' : 'current-password';
    ui.password.minLength = registering ? 8 : 0;
    ui.error.textContent = '';
  }

  function sessionExpired() {
    user = null;
    projects = [];
    render();
    showAuth('Сеанс завершився. Увійдіть знову.');
  }

  async function signedIn(account) {
    user = account;
    // A project left over from another account must not be written into it.
    if (current?.id && current.owner !== user.email) {
      setCurrent({ ...current, id: null, owner: null, savedJson: '' });
    }
    await refreshList();
    if (!current) return;
    if (!current.id) {
      await storeCurrent();
      await refreshList();
      app.message('Відкритий проєкт збережено у ваш обліковий запис.', true);
    } else {
      retryAt = 0;
      await save();
    }
  }

  async function logout() {
    if (!(await canLeave())) return;
    await api.logout();
    user = null;
    session += 1;
    setCurrent(null);
    app.close();
    app.message('');
    await refreshList();
  }

  function toggleMenu(open = ui.userDropdown.hidden) {
    ui.userDropdown.hidden = !open;
    ui.userBtn.setAttribute('aria-expanded', String(open));
  }

  // ---------- Events ----------
  ui.userBtn.addEventListener('click', () => toggleMenu());
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.user-menu')) toggleMenu(false);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggleMenu(false);
  });
  ui.loginMenuBtn.addEventListener('click', () => { toggleMenu(false); showAuth(); });
  ui.noteLoginBtn.addEventListener('click', () => showAuth());
  ui.logoutBtn.addEventListener('click', () => { toggleMenu(false); exclusive(logout); });

  ui.toggle.addEventListener('click', () => { registering = !registering; updateAuthMode(); });
  ui.cancel.addEventListener('click', () => ui.dialog.close());
  ui.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    ui.submit.disabled = true;
    ui.error.textContent = '';
    try {
      const send = registering ? api.register : api.login;
      const { user: account } = await send(ui.email.value, ui.password.value);
      ui.dialog.close();
      ui.form.reset();
      await signedIn(account);
    } catch (err) {
      if (ui.dialog.open) ui.error.textContent = err.message;
      else app.message(err.message);
    } finally {
      ui.submit.disabled = false;
    }
  });

  ui.newBtn.addEventListener('click', () => exclusive(createNew));
  ui.continueBtn.addEventListener('click', () => app.showEditor());

  ui.importBtn.addEventListener('click', () => {
    if (!window.showOpenFilePicker) {
      ui.importFile.click();
      return;
    }
    exclusive(async () => {
      let handle;
      try {
        [handle] = await window.showOpenFilePicker({
          types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
        });
      } catch (err) {
        if (err.name === 'AbortError') return;
        throw err;
      }
      const file = await handle.getFile();
      await importText(await file.text(), file.name, handle);
    });
  });

  ui.importFile.addEventListener('change', () => {
    const file = ui.importFile.files?.[0];
    if (!file) return;
    exclusive(async () => {
      const text = await file.text();
      ui.importFile.value = ''; // allow re-importing the same file
      await importText(text, file.name, null);
    });
  });

  // Returning to the start page shows up-to-date cards.
  byId('homeBtn').addEventListener('click', async () => {
    await save();
    await refreshList();
  });

  setInterval(() => {
    if (current?.id && user && Date.now() >= retryAt) save();
  }, AUTOSAVE_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
  window.addEventListener('beforeunload', (e) => {
    if (!isDirty()) return;
    save();
    e.preventDefault();
  });

  render();
  api.me()
    .then(({ user: account }) => { user = account; return refreshList(); })
    .catch(() => { serverOnline = false; render(); });
  // Templates need no account, so they load independently of the sign-in state.
  api.listTemplates()
    .then((data) => { templates = data.templates; renderTemplates(); })
    .catch(() => { templates = []; renderTemplates(); });

  return {
    // Ctrl+S: returns false when the project isn't stored on the server.
    saveToServer() {
      if (!current?.id) return false;
      retryAt = 0;
      save();
      return true;
    },
    // A guest's project counts as saved once it has been written to a file.
    markExported() {
      if (current && !current.id) current.savedJson = snapshot();
    },
  };
}
