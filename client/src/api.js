const TOKEN_KEY = 'expiry_agent_token';
const ACTIVE_PHARMACY_KEY = 'expiry_agent_active_pharmacy';

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage errors in restricted browsers.
  }
}

export function getActivePharmacyId() {
  try { return sessionStorage.getItem(ACTIVE_PHARMACY_KEY) || ''; } catch { return ''; }
}

export function setActivePharmacyId(id) {
  try {
    if (id) sessionStorage.setItem(ACTIVE_PHARMACY_KEY, id);
    else sessionStorage.removeItem(ACTIVE_PHARMACY_KEY);
  } catch {
    // Ignore storage errors in restricted browsers.
  }
}

export async function apiRequest(path, { method = 'GET', body, isFormData = false } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const activePharmacyId = getActivePharmacyId();
  if (token && activePharmacyId) headers['X-Pharmacy-Id'] = activePharmacyId;
  if (body !== undefined && !isFormData) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, { method, headers, body });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data?.error || 'REQUEST_FAILED';
    err.data = data;
    throw err;
  }
  return data;
}

export async function downloadFile(path, filename) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, { headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
