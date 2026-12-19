/**
 * Layout da tela da live (1080×1920). Cada elemento tem posição, tamanho e estilo editáveis no painel,
 * como num editor tipo Canva. Tudo é validado em sanitizeLayout (vem do disco, do WebSocket, do navegador).
 */
export const CANVAS_W = 1080;
export const CANVAS_H = 1920;

export type ElementId =
  | 'title'
  | 'subtitle'
  | 'statPoints'
  | 'statSize'
  | 'statRecord'
  | 'statTime'
  | 'lives'
  | 'status'
  | 'golden'
  | 'board'
  | 'giftTitle'
  | 'gifts'
  | 'ranking'
  | 'events'
  | 'alert';

export const ELEMENT_IDS: ElementId[] = [
  'title',
  'subtitle',
  'statPoints',
  'statSize',
  'statRecord',
  'statTime',
  'lives',
  'status',
  'golden',
  'board',
  'giftTitle',
  'gifts',
  'ranking',
  'events',
  'alert',
];

export interface LayoutElement {
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  /** Transparência do elemento inteiro (0–1). */
  opacity: number;
  /** Fundo (cor + transparência), borda e cantos. */
  bg: string;
  bgAlpha: number;
  border: string;
  borderWidth: number;
  radius: number;
  /** Cor do texto principal / destaque. */
  color: string;
  /** Multiplicador do tamanho da letra (1 = padrão do elemento). */
  fontScale: number;
  /** Texto editável (título, rótulos). Vazio = usa o padrão. */
  text: string;
  /** Só para os presentes: quantidade de colunas da grade. */
  cols: number;
}

export type CustomKind = 'text' | 'image' | 'box';
export type TextAlign = 'left' | 'center' | 'right';

/** Elemento extra criado pelo usuário: texto, imagem (link) ou caixa colorida. */
export interface CustomElement extends LayoutElement {
  id: string;
  kind: CustomKind;
  /** Endereço da imagem (https://… ou /caminho). */
  src: string;
  bold: boolean;
  align: TextAlign;
}

export interface Layout {
  elements: Record<ElementId, LayoutElement>;
  custom: CustomElement[];
  /** Imagem de fundo opcional (cobre a tela) e o quanto ela aparece. */
  bgImage: string;
  bgImageOpacity: number;
}

/** Quais controles o editor mostra para cada elemento. */
export interface ElementMeta {
  label: string;
  /** Mostra fundo/borda/cantos. */
  box: boolean;
  /** Mostra cor do texto e tamanho da letra. */
  text: boolean;
  /** Campo de texto editável (rótulo). */
  textLabel?: string;
  /** Pode ser escondido. */
  hideable: boolean;
  cols?: boolean;
}

export const ELEMENT_META: Record<ElementId, ElementMeta> = {
  title: { label: 'Título', box: false, text: true, textLabel: 'Texto do título', hideable: true },
  subtitle: { label: 'Subtítulo', box: false, text: true, textLabel: 'Texto do subtítulo', hideable: true },
  statPoints: { label: 'Cartão: Pontos', box: true, text: true, textLabel: 'Rótulo', hideable: true },
  statSize: { label: 'Cartão: Tamanho', box: true, text: true, textLabel: 'Rótulo', hideable: true },
  statRecord: { label: 'Cartão: Recorde', box: true, text: true, textLabel: 'Rótulo', hideable: true },
  statTime: { label: 'Cartão: Tempo', box: true, text: true, textLabel: 'Rótulo', hideable: true },
  lives: { label: 'Vidas (corações)', box: false, text: true, hideable: true },
  status: { label: 'Status (escudo/piloto)', box: false, text: true, hideable: true },
  golden: { label: 'Maçã dourada (likes)', box: false, text: true, hideable: true },
  board: { label: 'Tabuleiro (a cobra)', box: false, text: false, hideable: false },
  giftTitle: { label: 'Título dos presentes', box: true, text: true, textLabel: 'Texto', hideable: true },
  gifts: { label: 'Presentes (cartões)', box: true, text: true, hideable: true, cols: true },
  ranking: { label: 'Ranking', box: true, text: true, textLabel: 'Título do painel', hideable: true },
  events: { label: 'Últimos eventos', box: true, text: true, textLabel: 'Título do painel', hideable: true },
  alert: { label: 'Alerta de presente', box: true, text: true, hideable: true },
};

const el = (x: number, y: number, w: number, h: number, o: Partial<LayoutElement> = {}): LayoutElement => ({
  x,
  y,
  w,
  h,
  visible: true,
  opacity: 1,
  bg: '#0a0626',
  bgAlpha: 0,
  border: '#ffffff',
  borderWidth: 0,
  radius: 24,
  color: '#ffffff',
  fontScale: 1,
  text: '',
  cols: 6,
  ...o,
});

const stat = (i: number, color: string, label: string): LayoutElement =>
  el(40 + i * 255, 150, 235, 100, { bg: '#0a0626', bgAlpha: 0.72, border: color, borderWidth: 3, radius: 24, color, text: label });

export function defaultLayout(): Layout {
  return {
    elements: {
      title: el(40, 20, 1000, 84, { text: '' }),
      subtitle: el(40, 104, 1000, 38, { color: '#d9d4ff', text: 'A cobra joga sozinha — os presentes mudam o jogo!' }),
      statPoints: stat(0, '#ffd166', 'PONTOS'),
      statSize: stat(1, '#7dffb2', 'TAMANHO'),
      statRecord: stat(2, '#ff8fab', 'RECORDE'),
      statTime: stat(3, '#4fe3ff', 'TEMPO'),
      lives: el(40, 258, 300, 34),
      status: el(340, 258, 400, 34, { color: '#4fe3ff' }),
      golden: el(740, 258, 300, 34, { color: '#ffd166' }),
      board: el(30, 296, 1020, 1124, { radius: 18 }),
      giftTitle: el(40, 1424, 1000, 36, { text: '🎁 MANDE UM PRESENTE E VEJA O QUE ACONTECE' }),
      gifts: el(40, 1464, 1000, 290, { bg: '#0a0626', bgAlpha: 0.8, borderWidth: 3, radius: 20, cols: 6 }),
      ranking: el(40, 1764, 490, 148, { bg: '#0a0626', bgAlpha: 0.78, border: '#ffd166', borderWidth: 3, radius: 26, color: '#ffd166', text: '🏆 TOP 5 AJUDANTES' }),
      events: el(550, 1764, 490, 148, { bg: '#0a0626', bgAlpha: 0.78, border: '#4fe3ff', borderWidth: 3, radius: 26, color: '#4fe3ff', text: '📣 ÚLTIMOS EVENTOS' }),
      alert: el(60, 318, 960, 176, { bg: '#0c0728', bgAlpha: 0.94, borderWidth: 5, radius: 36 }),
    },
    custom: [],
    bgImage: '',
    bgImageOpacity: 0.6,
  };
}

export const DEFAULT_LAYOUT: Layout = defaultLayout();

/** Estilos prontos de tela. */
export const LAYOUT_PRESETS: Record<string, { label: string; make: () => Layout }> = {
  padrao: { label: 'Padrão (presentes em destaque)', make: defaultLayout },
  jogo: {
    label: 'Jogo grande (sem ranking)',
    make: () => {
      const l = defaultLayout();
      l.elements.board = { ...l.elements.board, y: 300, h: 1060 };
      l.elements.giftTitle = { ...l.elements.giftTitle, y: 1372 };
      l.elements.gifts = { ...l.elements.gifts, y: 1418, h: 470 };
      l.elements.ranking.visible = false;
      l.elements.events.visible = false;
      return l;
    },
  },
  minimo: {
    label: 'Mínimo (só jogo + presentes)',
    make: () => {
      const l = defaultLayout();
      for (const id of ['subtitle', 'statSize', 'statRecord', 'lives', 'status', 'golden', 'ranking', 'events'] as ElementId[]) l.elements[id].visible = false;
      l.elements.statPoints = { ...l.elements.statPoints, x: 40, w: 500 };
      l.elements.statTime = { ...l.elements.statTime, x: 580, w: 460 };
      l.elements.board = { ...l.elements.board, y: 270, h: 1130 };
      l.elements.giftTitle = { ...l.elements.giftTitle, y: 1420 };
      l.elements.gifts = { ...l.elements.gifts, y: 1466, h: 420 };
      return l;
    },
  },
};

/* ------------------------------------------------------------------ */
/* Validação                                                            */
/* ------------------------------------------------------------------ */

const HEX = /^#[0-9a-fA-F]{6}$/;
export const MAX_CUSTOM = 16;

function num(v: unknown, min: number, max: number, fb: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fb;
  return Math.min(max, Math.max(min, n));
}
function col(v: unknown, fb: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fb;
}
function str(v: unknown, max: number, fb: string): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : fb;
}
/** Só aceita imagem por https:// ou por caminho do próprio site (/gifts/x.png). Nada de javascript: nem data:. */
export function safeImageSrc(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim().slice(0, 600);
  if (/^https:\/\/[^\s]+$/i.test(s)) return s;
  if (/^\/[a-zA-Z0-9_\-./]+$/.test(s) && !s.includes('..') && !s.startsWith('//')) return s;
  return '';
}

function sanitizeElement(input: unknown, d: LayoutElement): LayoutElement {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    x: Math.round(num(o.x, -400, CANVAS_W + 400, d.x)),
    y: Math.round(num(o.y, -400, CANVAS_H + 400, d.y)),
    w: Math.round(num(o.w, 16, CANVAS_W + 400, d.w)),
    h: Math.round(num(o.h, 16, CANVAS_H + 400, d.h)),
    visible: typeof o.visible === 'boolean' ? o.visible : d.visible,
    opacity: num(o.opacity, 0, 1, d.opacity),
    bg: col(o.bg, d.bg),
    bgAlpha: num(o.bgAlpha, 0, 1, d.bgAlpha),
    border: col(o.border, d.border),
    borderWidth: num(o.borderWidth, 0, 16, d.borderWidth),
    radius: Math.round(num(o.radius, 0, 120, d.radius)),
    color: col(o.color, d.color),
    fontScale: num(o.fontScale, 0.3, 4, d.fontScale),
    text: str(o.text, 80, d.text),
    cols: Math.round(num(o.cols, 1, 11, d.cols)),
  };
}

export function sanitizeLayout(input: unknown): Layout {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = defaultLayout();
  const els = (o.elements && typeof o.elements === 'object' ? o.elements : {}) as Record<string, unknown>;
  const elements = {} as Record<ElementId, LayoutElement>;
  for (const id of ELEMENT_IDS) elements[id] = sanitizeElement(els[id], d.elements[id]);
  // O tabuleiro nunca some.
  elements.board.visible = true;
  // Layout salvo com a posição antiga padrão (tabuleiro menor): passa para o novo tabuleiro maior.
  const OLD: Partial<Record<ElementId, [number, number]>> = { board: [300, 960], giftTitle: [1268, 40], gifts: [1314, 352], ranking: [1680, 224], events: [1680, 224] };
  if ((Object.keys(OLD) as ElementId[]).every((id) => elements[id].y === OLD[id]![0] && elements[id].h === OLD[id]![1])) {
    for (const id of Object.keys(OLD) as ElementId[]) elements[id] = { ...elements[id], x: d.elements[id].x, y: d.elements[id].y, w: d.elements[id].w, h: d.elements[id].h };
  }

  const custom: CustomElement[] = [];
  if (Array.isArray(o.custom)) {
    const seen = new Set<string>();
    for (const raw of o.custom.slice(0, MAX_CUSTOM)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const id = typeof r.id === 'string' && /^[a-z0-9]{1,12}$/.test(r.id) ? r.id : `c${custom.length + 1}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const kind: CustomKind = r.kind === 'image' || r.kind === 'box' ? r.kind : 'text';
      const base = sanitizeElement(r, el(40, 40, 300, 100, { text: 'Texto' }));
      custom.push({
        ...base,
        id,
        kind,
        src: safeImageSrc(r.src),
        bold: typeof r.bold === 'boolean' ? r.bold : true,
        align: r.align === 'left' || r.align === 'right' ? r.align : 'center',
      });
    }
  }
  return {
    elements,
    custom,
    bgImage: safeImageSrc(o.bgImage),
    bgImageOpacity: num(o.bgImageOpacity, 0, 1, d.bgImageOpacity),
  };
}

/** Novo elemento extra no meio da tela. */
export function newCustom(kind: CustomKind, existing: CustomElement[]): CustomElement {
  let n = existing.length + 1;
  while (existing.some((c) => c.id === `c${n}`)) n++;
  const base = el(240, 820, 600, 120, {
    text: kind === 'text' ? 'SEU TEXTO AQUI' : '',
    color: '#ffffff',
    bg: kind === 'box' ? '#ff4fd8' : '#0a0626',
    bgAlpha: kind === 'box' ? 0.85 : 0,
    radius: 24,
  });
  if (kind === 'image') {
    base.w = 300;
    base.h = 300;
    base.x = 390;
    base.y = 700;
  }
  return { ...base, id: `c${n}`, kind, src: '', bold: true, align: 'center' };
}
