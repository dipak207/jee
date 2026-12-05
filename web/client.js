const sessionKey = 'jee.active-attempt';

export function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null');
  } catch {
    return null;
  }
}

export function writeSession(session) {
  if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
  else sessionStorage.removeItem(sessionKey);
}

export async function request(path, { method = 'GET', token, body, keepalive } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api${path}`, { method, headers, body: JSON.stringify(body), keepalive });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error ?? 'The server could not complete the request.');
    error.status = response.status;
    error.attempt = data.attempt;
    throw error;
  }
  return data;
}

export function fullscreenSupported() {
  return Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);
}

export async function enterFullscreen() {
  if (!fullscreenSupported()) throw new Error('Open this exam in a browser that supports fullscreen.');
  if (document.fullscreenElement !== document.documentElement) {
    await document.documentElement.requestFullscreen();
  }
  if (document.fullscreenElement !== document.documentElement) {
    throw new Error('The exam could not enter fullscreen.');
  }
}

export function examEnvironmentReady() {
  return document.fullscreenElement === document.documentElement
    && document.visibilityState === 'visible' && document.hasFocus();
}

export function secondsLabel(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export const subjectLabels = {
  physics: 'Physics', chemistry: 'Chemistry', mathematics: 'Mathematics'
};
