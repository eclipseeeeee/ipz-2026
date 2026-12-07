export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(method, url, body) {
  let res;
  let data = null;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if ((res.headers.get('content-type') || '').includes('application/json')) data = await res.json();
  } catch {
    throw new ApiError(0, 'Сервер недоступний');
  }
  if (res.status === 204) return null;
  if (!res.ok || !data) throw new ApiError(res.status, data?.error || 'Сервер недоступний');
  return data;
}

const projectUrl = (id) => `/api/projects/${encodeURIComponent(id)}`;

export const api = {
  me: () => request('GET', '/api/auth/me'),
  register: (email, password) => request('POST', '/api/auth/register', { email, password }),
  login: (email, password) => request('POST', '/api/auth/login', { email, password }),
  logout: () => request('POST', '/api/auth/logout'),
  listProjects: () => request('GET', '/api/projects'),
  getProject: (id) => request('GET', projectUrl(id)),
  createProject: (name, data) => request('POST', '/api/projects', { name, data }),
  updateProject: (id, changes) => request('PUT', projectUrl(id), changes),
  deleteProject: (id) => request('DELETE', projectUrl(id)),
  listTemplates: () => request('GET', '/api/templates'),
  getTemplate: (id) => request('GET', `/api/templates/${encodeURIComponent(id)}`),
};
