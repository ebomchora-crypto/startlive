import { DEFAULT_SETTINGS, sanitizeSettings, type GameSettings } from '@startlive/shared';

const K = {
  workerUrl: 'startlive.workerUrl',
  adminToken: 'startlive.adminToken',
  username: 'startlive.username',
  settings: 'startlive.settings',
};

export const DEFAULT_WORKER_URL = process.env.NEXT_PUBLIC_WORKER_URL || 'ws://localhost:8787';

function get(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function set(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* modo privado / quota: ignora */
  }
}

export interface SavedPanel {
  workerUrl: string;
  adminToken: string;
  username: string;
  settings: GameSettings | null;
}

export function loadPanel(): SavedPanel {
  const rawSettings = get(K.settings);
  let settings: GameSettings | null = null;
  if (rawSettings) {
    try {
      settings = sanitizeSettings(JSON.parse(rawSettings));
    } catch {
      settings = null;
    }
  }
  return {
    workerUrl: get(K.workerUrl) || DEFAULT_WORKER_URL,
    adminToken: get(K.adminToken) || '',
    username: get(K.username) || '',
    settings,
  };
}

export function savePanel(p: Partial<Omit<SavedPanel, 'settings'>> & { settings?: GameSettings }): void {
  if (p.workerUrl !== undefined) set(K.workerUrl, p.workerUrl);
  if (p.adminToken !== undefined) set(K.adminToken, p.adminToken);
  if (p.username !== undefined) set(K.username, p.username);
  if (p.settings !== undefined) set(K.settings, JSON.stringify(p.settings));
}

export { DEFAULT_SETTINGS };
