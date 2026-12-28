import { CANVAS_H, CANVAS_W, defaultLayout, type ElementId, type Layout } from './layout';

/**
 * Vídeo na tela da live (do YouTube, de um link .mp4, da câmera ou da tela). O vídeo ocupa uma área da tela e o jogo
 * é reorganizado ao redor dela. Tudo é calculado no overlay (vem pelo link), sem depender do worker.
 */
export interface VideoRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type VideoModeId = 'meio' | 'meio-inv' | 'faixa' | 'faixa-baixo' | 'pip' | 'livre';

export const VIDEO_MODES: Record<VideoModeId, { label: string; hint: string }> = {
  meio: { label: '½ tela: vídeo em cima, jogo embaixo', hint: 'Metade vídeo, metade jogo da cobrinha' },
  'meio-inv': { label: '½ tela: jogo em cima, vídeo embaixo', hint: 'Jogo na metade de cima' },
  faixa: { label: 'Faixa de vídeo no topo (16:9)', hint: 'Vídeo largo em cima, jogo grande embaixo' },
  'faixa-baixo': { label: 'Faixa de vídeo embaixo (16:9)', hint: 'Jogo grande em cima, vídeo largo embaixo' },
  pip: { label: 'Vídeo pequeno no canto superior', hint: 'Jogo quase inteiro, vídeo no cantinho' },
  livre: { label: 'Livre: eu escolho a posição', hint: 'Você define X, Y, largura e altura' },
};

export const VIDEO_MODE_IDS = Object.keys(VIDEO_MODES) as VideoModeId[];

export function isVideoMode(v: unknown): v is VideoModeId {
  return typeof v === 'string' && v in VIDEO_MODES;
}

const HIDE: ElementId[] = ['title', 'subtitle', 'lives', 'status', 'golden', 'giftTitle', 'ranking', 'events'];

/** Arruma o jogo (cartões, tabuleiro e presentes) dentro de uma faixa da tela. */
function compactGame(l: Layout, y0: number, h: number): void {
  for (const id of HIDE) l.elements[id].visible = false;
  const giftsH = h > 1100 ? 300 : 200;
  const stats: ElementId[] = ['statPoints', 'statSize', 'statRecord', 'statTime'];
  stats.forEach((id, i) => {
    l.elements[id] = { ...l.elements[id], x: 40 + i * 255, y: y0 + 8, w: 235, h: 78, fontScale: 0.75 };
  });
  const boardY = y0 + 94;
  const boardH = h - 94 - giftsH - 16;
  l.elements.board = { ...l.elements.board, x: 40, y: boardY, w: 1000, h: boardH };
  l.elements.gifts = { ...l.elements.gifts, x: 40, y: boardY + boardH + 8, w: 1000, h: giftsH, cols: 6 };
}

export function applyVideoMode(base: Layout, mode: VideoModeId | null, free?: Partial<VideoRect>): { layout: Layout; rect: VideoRect | null } {
  if (!mode) return { layout: base, rect: null };
  const l: Layout = JSON.parse(JSON.stringify(base)) as Layout;
  const full = defaultLayout();
  switch (mode) {
    case 'meio': {
      compactGame(l, 960, 960);
      return { layout: l, rect: { x: 0, y: 0, w: CANVAS_W, h: 960 } };
    }
    case 'meio-inv': {
      compactGame(l, 0, 960);
      return { layout: l, rect: { x: 0, y: 960, w: CANVAS_W, h: 960 } };
    }
    case 'faixa': {
      compactGame(l, 608, CANVAS_H - 608);
      return { layout: l, rect: { x: 0, y: 0, w: CANVAS_W, h: 608 } };
    }
    case 'faixa-baixo': {
      compactGame(l, 0, CANVAS_H - 608);
      return { layout: l, rect: { x: 0, y: CANVAS_H - 608, w: CANVAS_W, h: 608 } };
    }
    case 'pip': {
      l.elements.title = { ...full.elements.title, w: 640, fontScale: 0.8 };
      l.elements.subtitle.visible = false;
      for (const id of ['statPoints', 'statSize', 'statRecord', 'statTime'] as ElementId[]) l.elements[id] = { ...l.elements[id], y: 232 };
      for (const id of ['lives', 'status', 'golden'] as ElementId[]) l.elements[id] = { ...l.elements[id], y: 340 };
      l.elements.board = { ...l.elements.board, y: 384, h: 876 };
      return { layout: l, rect: { x: 700, y: 16, w: 340, h: 200 } };
    }
    case 'livre': {
      const c = (v: unknown, min: number, max: number, fb: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fb;
      };
      return {
        layout: l,
        rect: {
          x: c(free?.x, 0, CANVAS_W - 40, 40),
          y: c(free?.y, 0, CANVAS_H - 40, 20),
          w: c(free?.w, 40, CANVAS_W, 500),
          h: c(free?.h, 40, CANVAS_H, 280),
        },
      };
    }
  }
}

/** Interpreta um link do YouTube (vídeo ou playlist). */
export function parseYouTube(raw: string): { id: string; list: string } | null {
  let id = '';
  let list = '';
  try {
    const u = new URL(raw.trim());
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(u.hostname)) return null;
    list = u.searchParams.get('list') ?? '';
    id = u.hostname.includes('youtu.be') ? u.pathname.slice(1) : (u.searchParams.get('v') ?? u.pathname.split('/').filter(Boolean).pop() ?? '');
  } catch {
    return null;
  }
  id = id.replace(/[^\w-]/g, '').slice(0, 20);
  list = list.replace(/[^\w-]/g, '').slice(0, 60);
  return id || list ? { id, list } : null;
}

export type VideoSource = { kind: 'youtube'; id: string; list: string } | { kind: 'file'; url: string } | { kind: 'camera' } | { kind: 'screen' } | { kind: 'local' };

export function parseVideoSource(raw: string): VideoSource | null {
  const s = raw.trim();
  if (s === 'cam') return { kind: 'camera' };
  if (s === 'tela') return { kind: 'screen' };
  if (s === 'arquivo') return { kind: 'local' };
  const yt = parseYouTube(s);
  if (yt) return { kind: 'youtube', ...yt };
  if (/^https:\/\/[^\s]+$/i.test(s) && s.length < 800) return { kind: 'file', url: s };
  return null;
}

/** Formato 4:5 (1080×1350) centralizado na tela vertical; o resto fica preto. Funciona melhor em vários celulares. */
export const FRAME_45 = { y: (CANVAS_H - 1350) / 2, h: 1350 } as const;

export function applyFormat45(base: Layout): Layout {
  const l: Layout = JSON.parse(JSON.stringify(base)) as Layout;
  const y0 = FRAME_45.y;
  for (const id of ['ranking', 'events'] as ElementId[]) l.elements[id].visible = false;
  l.elements.title = { ...l.elements.title, x: 40, y: y0 + 4, w: 1000, h: 56 };
  // Chamada para presentes (live de presentes): mostra o que cada um faz. Só troca o texto padrão antigo; um texto seu é mantido.
  const sub = l.elements.subtitle;
  l.elements.subtitle = { ...sub, visible: true, x: 40, y: y0 + 58, w: 1000, h: 34, text: !sub.text || sub.text.startsWith('A cobra joga sozinha') ? '🌹 Rosa = 1 maçã · 🎩 Chapéu = 10 bombas · 🦁 Leão = FIM da live' : sub.text };
  const stats: ElementId[] = ['statPoints', 'statSize', 'statRecord', 'statTime'];
  stats.forEach((id, i) => {
    l.elements[id] = { ...l.elements[id], x: 40 + i * 255, y: y0 + 96, w: 235, h: 78, fontScale: 0.78 };
  });
  l.elements.lives = { ...l.elements.lives, x: 40, y: y0 + 178, w: 300, h: 30 };
  l.elements.status = { ...l.elements.status, x: 340, y: y0 + 178, w: 400, h: 30 };
  l.elements.golden = { ...l.elements.golden, x: 740, y: y0 + 178, w: 300, h: 30 };
  l.elements.board = { ...l.elements.board, x: 30, y: y0 + 212, w: 1020, h: 822 };
  l.elements.giftTitle = { ...l.elements.giftTitle, x: 40, y: y0 + 1038, w: 1000, h: 30 };
  l.elements.gifts = { ...l.elements.gifts, x: 40, y: y0 + 1072, w: 1000, h: 272, cols: 6 };
  l.elements.alert = { ...l.elements.alert, x: 40, y: y0 + 214, w: 1000, h: 150 };
  return l;
}
