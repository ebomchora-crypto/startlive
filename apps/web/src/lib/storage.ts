import { DEFAULT_SETTINGS, sanitizeSettings, type GameSettings } from '@startlive/shared';

const K = {
  workerUrl: 'startlive.workerUrl',
  adminToken: 'startlive.adminToken',
  username: 'startlive.username',
  settings: 'startlive.settings',
};

/** Token padrão do painel (a pedido do dono). Quem abrir o site já entra conectado: troque o ADMIN_TOKEN no Render se quiser restringir. */
const DEFAULT_ADMIN_TOKEN = process.env.NEXT_PUBLIC_ADMIN_TOKEN || '1M529CgUORyriPhz0ouZNbM1D4KSL9F4';

const HOSTED_WORKER_URL = 'wss://startlive-worker.onrender.com';

/** Endereço do worker: variável de ambiente > localhost (rodando local) > worker hospedado (celular, outro PC). */
export const DEFAULT_WORKER_URL =
  process.env.NEXT_PUBLIC_WORKER_URL ||
  (typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) ? 'ws://localhost:8787' : HOSTED_WORKER_URL);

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
    adminToken: get(K.adminToken) || DEFAULT_ADMIN_TOKEN,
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
