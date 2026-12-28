import {
  CANVAS_H as H,
  CANVAS_W as W,
  GIFTS,
  MAX_LIVES,
  type CustomElement,
  type GiftDef,
  type GameSettings,
  type LayoutElement,
  type Theme,
} from '@startlive/shared';
import type { AlertItem, GameSession } from './session';
import { AmbientFx } from './fx';
import { Scene3D } from './render3d';

export { W, H };

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, "Apple Color Emoji", "Noto Color Emoji", sans-serif';

type Ctx = CanvasRenderingContext2D;

/* ------------------------------------------------------------------ */
/* Utilitários                                                          */
/* ------------------------------------------------------------------ */

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

function fit(ctx: Ctx, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

/** Define a fonte no maior tamanho (até `px`) em que o texto ainda cabe em `maxW`. Retorna o tamanho usado. */
function fontFit(ctx: Ctx, text: string, weight: number, px: number, maxW: number): number {
  ctx.font = `${weight} ${px}px ${FONT}`;
  const w = ctx.measureText(text).width;
  if (w > maxW && w > 0) {
    px = Math.max(8, (px * maxW) / w);
    ctx.font = `${weight} ${px}px ${FONT}`;
  }
  return px;
}

function hexRgb(h: string): [number, number, number] {
  if (!h.startsWith('#')) {
    const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(h);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
function rgba(h: string, a: number): string {
  const c = hexRgb(h);
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}
function mix(a: string, b: string, t: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i]! - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
export function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function giftAccent(g: GiftDef): string {
  const e = g.effect;
  if (e.end) return '#b693ff';
  if (e.apples > 0 && e.bombs > 0) return '#ffb703';
  return e.bombs > 0 ? '#ff5d8a' : '#7dffb2';
}
function giftBig(g: GiftDef): string {
  const e = g.effect;
  if (e.end) return '🌌 FIM';
  if (e.apples > 0 && e.bombs > 0) return `${e.apples}🍎 ${e.bombs}💣`;
  return e.bombs > 0 ? `${e.bombs}💣` : `${e.apples}🍎`;
}
function giftSmall(g: GiftDef): string {
  const e = g.effect;
  if (e.end) return 'encerra a live';
  if (e.apples > 0 && e.bombs > 0) return 'maçãs + bombas';
  return e.bombs > 0 ? 'bombas' : 'maçãs';
}

export interface RenderInfo {
  /** Texto de aviso (ex.: desconectado do worker). */
  warning?: string | null;
}

interface Sprite {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
}

/**
 * Desenha a tela da live. Feito para ser LEVE:
 *  - o que não muda a cada quadro (fundo, painéis, cartões de presentes, textos fixos) vai para camadas em cache;
 *  - nada de sombras (shadowBlur) nem gradientes novos por quadro: maçãs, bombas e emojis são sprites em cache;
 *  - a resolução interna é ajustável (`setScale`), então celulares e PCs fracos desenham bem menos pixels.
 * Tudo é posicionado por `settings.layout` (editor visual do painel), em coordenadas 1080×1920.
 */
export class OverlayRenderer {
  private ctx: Ctx;
  private scale = 1;

  private ambient = new AmbientFx();
  /** Câmera 3D diagonal seguindo a cobra (desligue com &cam=2d). */
  view3d = false;
  private scene3d = new Scene3D();
  private vw = 0;
  private vh = 0;
  /** Faixa visível (formato 4:5): o resto da tela fica preto. */
  frame: { y: number; h: number } | null = null;
  private below: HTMLCanvasElement | null = null;
  private bgLayer: HTMLCanvasElement | null = null;
  private above: HTMLCanvasElement | null = null;
  private staticKey = '';
  private lastSettings: GameSettings | null = null;
  private settingsKey = '';

  private boardLayer: HTMLCanvasElement | null = null;
  private boardKey = '';
  private cell = 0;
  private bx = 0;
  private by = 0;

  private sprites = new Map<string, Sprite>();
  private images = new Map<string, HTMLImageElement>();
  private imgLoaded = 0;
  private measure: Ctx;

  constructor(private canvas: HTMLCanvasElement, scale = 1) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D indisponível');
    this.ctx = ctx;
    this.measure = document.createElement('canvas').getContext('2d')!;
    this.setScale(scale);
  }

  /** Resolução interna = 1080×1920 × escala. Menor escala = bem mais leve. */
  setScale(s: number): void {
    const sc = Math.min(1, Math.max(0.2, s));
    const w = Math.round(W * sc);
    const h = Math.round(H * sc);
    if (this.canvas.width === w && this.canvas.height === h && this.scale === sc) return;
    this.scale = sc;
    this.canvas.width = w;
    this.canvas.height = h;
    this.staticKey = '';
    this.boardKey = '';
    this.boardLayer = null;
    this.sprites.clear();
  }

  /** Centro (em pixels do design 1080×1920) de uma célula do tabuleiro, para partículas. */
  cellCenter = (x: number, y: number) => {
    if (this.view3d) return this.scene3d.cellCenter(x, y);
    return { x: this.bx + (x + 0.5) * this.cell, y: this.by + (y + 0.5) * this.cell };
  };

  /* ---------------------------------------------------------------- */
  /* Imagens e sprites                                                   */
  /* ---------------------------------------------------------------- */

  private image(src: string): HTMLImageElement | null {
    let img = this.images.get(src);
    if (!img) {
      img = new Image();
      img.onload = () => {
        this.imgLoaded++;
      };
      img.src = src;
      this.images.set(src, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  private layer(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    return c;
  }

  sprite(key: string, w: number, h: number, draw: (g: Ctx) => void): Sprite {
    let s = this.sprites.get(key);
    if (!s) {
      if (this.sprites.size > 400) this.sprites.clear();
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil(w * this.scale));
      c.height = Math.max(1, Math.ceil(h * this.scale));
      const g = c.getContext('2d')!;
      g.scale(this.scale, this.scale);
      draw(g);
      s = { canvas: c, w, h };
      this.sprites.set(key, s);
    }
    return s;
  }

  /** Texto (com emoji) pré-desenhado: emoji é caro de desenhar a cada quadro. */
  private textSprite(text: string, weight: number, px: number, color: string): Sprite {
    const key = `t|${text}|${weight}|${Math.round(px)}|${color}`;
    const cached = this.sprites.get(key);
    if (cached) return cached;
    this.measure.font = `${weight} ${px}px ${FONT}`;
    const w = Math.ceil(this.measure.measureText(text).width) + 8;
    const h = Math.ceil(px * 1.5);
    return this.sprite(key, w, h, (g) => {
      g.font = `${weight} ${px}px ${FONT}`;
      g.fillStyle = color;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.fillText(text, 4, h / 2);
    });
  }

  /** Desenha um texto em cache alinhado a esquerda/centro/direita dentro de [x, x+w], centrado em cy. */
  private putText(ctx: Ctx, text: string, weight: number, px: number, color: string, x: number, cy: number, w: number, align: 'left' | 'center' | 'right'): void {
    if (!text) return;
    const s = this.textSprite(text, weight, px, color);
    const tw = s.w - 8;
    const dx = align === 'left' ? x : align === 'right' ? x + w - tw : x + (w - tw) / 2;
    ctx.drawImage(s.canvas, dx - 4, cy - s.h / 2, s.w, s.h);
  }

  /* ---------------------------------------------------------------- */
  /* Quadro                                                              */
  /* ---------------------------------------------------------------- */

  render(s: GameSession, info: RenderInfo = {}): void {
    const ctx = this.ctx;
    const e = s.engine;
    const st = e.settings;
    this.ensureStatic(st);
    this.layoutBoard(e.cols, e.rows, st);
    s.cellCenter = this.cellCenter;

    // camada estática de baixo (1 desenho só)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(this.bgLayer!, 0, 0);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.ambient.lite = this.scale < 0.55;
    this.ambient.base = this.frame ? this.frame.y + this.frame.h : H;
    if (s.fx) this.ambient.drawBackground(ctx, s.now, st.theme, s.audio);
    // cards e textos fixos por cima das animações
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.below!, 0, 0);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);

    const E = st.layout.elements;
    this.dynStats(ctx, s, E);
    this.dynStatusRow(ctx, s, E);
    this.drawBoard(ctx, s, E.board);
    if (s.fx) this.ambient.drawBoardFx(ctx, this.bx, this.by, this.cell * e.cols, this.cell * e.rows, s.now, st.theme, s.audio);
    if (E.gifts.visible) this.dynGiftFlash(ctx, s, E.gifts);
    if (E.ranking.visible) this.dynRanking(ctx, s, E.ranking);
    if (E.events.visible) this.dynEvents(ctx, s, E.events);

    // elementos extras do usuário ficam por cima do jogo
    if (this.above) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.above, 0, 0);
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    }

    this.drawParticles(ctx, s);
    if (E.alert.visible) this.drawAlert(ctx, s.currentAlert, s.now, E.alert);
    if (this.frame) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, this.frame.y);
      ctx.fillRect(0, this.frame.y + this.frame.h, W, H - this.frame.y - this.frame.h);
    }
    if (info.warning) this.drawWarning(ctx, info.warning);
    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------- */
  /* Camadas estáticas                                                   */
  /* ---------------------------------------------------------------- */

  private ensureStatic(st: GameSettings): void {
    if (st !== this.lastSettings) {
      this.lastSettings = st;
      this.settingsKey = JSON.stringify([st.theme, st.layout]);
    }
    const key = `${this.settingsKey}|${this.imgLoaded}|${this.scale}`;
    if (key === this.staticKey && this.below) return;
    this.staticKey = key;
    this.boardKey = ''; // a moldura segue as cores do tema

    const below = this.layer();
    const g = below.getContext('2d')!;
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.paintBelow(g, st);
    this.below = below;
    const bg = this.layer();
    const gb = bg.getContext('2d', { alpha: false })!;
    gb.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.paintBg(gb, st);
    this.bgLayer = bg;

    if (st.layout.custom.some((c) => c.visible)) {
      const above = this.layer();
      const ga = above.getContext('2d')!;
      ga.setTransform(this.scale, 0, 0, this.scale, 0, 0);
      for (const c of st.layout.custom) if (c.visible) this.paintCustom(ga, c);
      this.above = above;
    } else {
      this.above = null;
    }
  }

  private paintBelow(g: Ctx, st: GameSettings): void {
    this.paintElements(g, st);
  }

  /** Só o fundo (gradiente, brilhos, imagem). Fica numa camada separada para as animações e as barras de som passarem POR BAIXO dos cards. */
  private paintBg(g: Ctx, st: GameSettings): void {
    const th = st.theme;
    const L = st.layout;
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, th.bgColor1);
    grad.addColorStop(0.5, mix(th.bgColor1, th.bgColor2, 0.55));
    grad.addColorStop(1, th.bgColor2);
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    for (const [x, y, r, col] of [
      [140, 160, 520, rgba(th.frameColor1, 0.18)],
      [960, 900, 560, rgba(th.frameColor2, 0.14)],
      [300, 1750, 540, rgba(th.snakeColor, 0.1)],
    ] as const) {
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, W, H);
    }
    g.fillStyle = 'rgba(255,255,255,0.05)';
    for (let y = 20; y < H; y += 48) for (let x = 20; x < W; x += 48) g.fillRect(x, y, 3, 3);
    if (L.bgImage) {
      const img = this.image(L.bgImage);
      if (img) {
        g.globalAlpha = L.bgImageOpacity;
        this.cover(g, img, 0, 0, W, H);
        g.globalAlpha = 1;
      }
    }
  }

  private paintElements(g: Ctx, st: GameSettings): void {
    const th = st.theme;
    const L = st.layout;
    const E = L.elements;
    void L;
    // títulos
    this.paintTitle(g, E.title, E.title.text || th.title, 800, 0.72, true, th);
    this.paintTitle(g, E.subtitle, E.subtitle.text, 600, 0.7, false, th);

    // cartões de estatística
    for (const id of ['statPoints', 'statSize', 'statRecord', 'statTime'] as const) {
      const e = E[id];
      if (!e.visible) continue;
      g.save();
      g.globalAlpha = e.opacity;
      this.paintBox(g, e);
      if (e.text) {
        const px = e.h * 0.2 * e.fontScale;
        fontFit(g, e.text, 700, px, e.w - 20);
        g.fillStyle = 'rgba(255,255,255,0.68)';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(e.text, e.x + e.w / 2, e.y + e.h * 0.28);
      }
      g.restore();
    }

    // título + cartões de presentes
    this.paintGiftTitle(g, E.giftTitle, th);
    if (E.gifts.visible) this.paintGifts(g, E.gifts);

    // painéis
    for (const id of ['ranking', 'events'] as const) {
      const e = E[id];
      if (!e.visible) continue;
      g.save();
      g.globalAlpha = e.opacity;
      this.paintBox(g, e);
      const k = Math.min(e.h / 224, e.w / 490) * e.fontScale;
      fontFit(g, e.text, 800, 27 * k, e.w - 40);
      g.fillStyle = e.color;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(e.text, e.x + 24 * k, e.y + 34 * k);
      g.restore();
    }
  }

  /** Cartão de vidro: sombra projetada, degradê, luz no topo, borda em degradê e brilho na cor de destaque. (Camada estática: shadowBlur sai de graça.) */
  private paintGlass(g: Ctx, x: number, y: number, w: number, h: number, radius: number, accent: string, bg: string, bgAlpha: number, bw: number): void {
    const acc = this.safeHex(accent);
    // sombra + brilho colorido por baixo
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.45)';
    g.shadowBlur = 8;
    g.shadowOffsetY = 4;
    g.fillStyle = rgba(bg, Math.max(0.5, bgAlpha));
    rr(g, x, y, w, h, radius);
    g.fill();
    g.restore();
    // corpo em degradê vertical (mais claro em cima)
    const body = g.createLinearGradient(0, y, 0, y + h);
    body.addColorStop(0, rgba(mix(bg, '#ffffff', 0.18), Math.min(1, bgAlpha + 0.1)));
    body.addColorStop(0.5, rgba(bg, bgAlpha));
    body.addColorStop(1, rgba(mix(bg, '#000000', 0.35), Math.min(1, bgAlpha + 0.05)));
    g.fillStyle = body;
    rr(g, x, y, w, h, radius);
    g.fill();
    // brilho de vidro no topo
    g.save();
    rr(g, x, y, w, h, radius);
    g.clip();
    const gl = g.createLinearGradient(0, y, 0, y + h * 0.5);
    gl.addColorStop(0, 'rgba(255,255,255,0.20)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl;
    g.fillRect(x, y, w, h * 0.5);
    // faixa de luz diagonal bem suave
    const sh = g.createLinearGradient(x, y, x + w, y + h);
    sh.addColorStop(0.2, 'rgba(255,255,255,0)');
    sh.addColorStop(0.35, 'rgba(255,255,255,0.07)');
    sh.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.fillStyle = sh;
    g.fillRect(x, y, w, h);
    g.restore();
    // borda em degradê (cor de destaque clara em cima → escura embaixo) + filete interno claro
    const bwid = Math.max(2, bw || 2);
    const bd = g.createLinearGradient(0, y, 0, y + h);
    bd.addColorStop(0, mix(acc, '#ffffff', 0.55));
    bd.addColorStop(0.5, acc);
    bd.addColorStop(1, mix(acc, '#000000', 0.35));
    g.strokeStyle = bd;
    g.lineWidth = bwid;
    rr(g, x + bwid / 2, y + bwid / 2, w - bwid, h - bwid, radius);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1.5;
    rr(g, x + bwid + 1.5, y + bwid + 1.5, w - bwid * 2 - 3, h - bwid * 2 - 3, Math.max(2, radius - bwid - 1));
    g.stroke();
  }

  private paintBox(g: Ctx, e: LayoutElement): void {
    if (e.bgAlpha > 0) {
      this.paintGlass(g, e.x, e.y, e.w, e.h, e.radius, e.borderWidth > 0 ? e.border : e.color, e.bg, e.bgAlpha, e.borderWidth);
    } else if (e.borderWidth > 0) {
      g.strokeStyle = e.border;
      g.lineWidth = e.borderWidth;
      g.globalAlpha *= 0.85;
      rr(g, e.x + e.borderWidth / 2, e.y + e.borderWidth / 2, e.w - e.borderWidth, e.h - e.borderWidth, e.radius);
      g.stroke();
      g.globalAlpha /= 0.85;
    }
  }

  private paintTitle(g: Ctx, e: LayoutElement, text: string, weight: number, hk: number, glow: boolean, th: Theme): void {
    if (!e.visible || !text) return;
    g.save();
    g.globalAlpha = e.opacity;
    fontFit(g, text, weight, e.h * hk * e.fontScale, e.w);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (glow) {
      g.shadowColor = 'rgba(0,0,0,0.5)';
      g.shadowBlur = 6;
      g.shadowOffsetY = 3;
    }
    g.fillStyle = e.color;
    g.fillText(text, e.x + e.w / 2, e.y + e.h / 2);
    g.restore();
  }

  private paintGiftTitle(g: Ctx, e: LayoutElement, th: Theme): void {
    if (!e.visible) return;
    g.save();
    g.globalAlpha = e.opacity;
    this.paintBox(g, e);
    if (e.text) {
      fontFit(g, e.text, 900, e.h * 0.74 * e.fontScale, e.w - 24);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.shadowColor = 'rgba(0,0,0,0.5)';
      g.shadowBlur = 6;
      g.shadowOffsetY = 3;
      g.fillStyle = e.color;
      g.fillText(e.text, e.x + e.w / 2, e.y + e.h / 2);
    }
    g.restore();
  }

  private giftRect(e: LayoutElement, i: number): { x: number; y: number; w: number; h: number } {
    const n = GIFTS.length;
    const cols = Math.max(1, Math.min(n, e.cols));
    const rows = Math.ceil(n / cols);
    const gap = 10;
    const cw = (e.w - gap * (cols - 1)) / cols;
    const ch = (e.h - gap * (rows - 1)) / rows;
    const r = Math.floor(i / cols);
    const c = i % cols;
    // última linha centralizada quando sobra espaço
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const offset = ((cols - inRow) * (cw + gap)) / 2;
    return { x: e.x + offset + c * (cw + gap), y: e.y + r * (ch + gap), w: cw, h: ch };
  }

  private paintGifts(g: Ctx, e: LayoutElement): void {
    g.save();
    g.globalAlpha = e.opacity;
    GIFTS.forEach((gift, i) => {
      const r = this.giftRect(e, i);
      const accent = giftAccent(gift);
      const k = Math.min(r.h / 173, r.w / 158);
      this.paintGlass(g, r.x, r.y, r.w, r.h, e.radius, accent, e.bg, Math.max(e.bgAlpha, 0.55), e.borderWidth || 2);
      const cx = r.x + r.w / 2;
      const img = this.image(gift.image);
      const is = 84 * k;
      if (img) {
        g.save();
        g.shadowColor = 'rgba(0,0,0,0.5)';
        g.shadowBlur = 10 * k;
        g.shadowOffsetY = 4 * k;
        g.drawImage(img, cx - is / 2, r.y + 6 * k, is, is);
        g.restore();
      }
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      fontFit(g, gift.label, 700, 17 * k * e.fontScale, r.w - 10);
      g.fillStyle = e.color;
      g.fillText(gift.label, cx, r.y + 98 * k);
      const big = giftBig(gift);
      const mixed = gift.effect.apples > 0 && gift.effect.bombs > 0;
      fontFit(g, big, 900, (mixed ? 24 : 30) * k * e.fontScale, r.w - 8);
      g.fillStyle = accent;
      g.fillText(big, cx, r.y + 126 * k);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      rr(g, r.x + r.w * 0.18, r.y + 140 * k, r.w * 0.64, 28 * k, 14 * k);
      g.fill();
      fontFit(g, `🪙 ${gift.coins.toLocaleString('pt-BR')}`, 700, 15 * k * e.fontScale, r.w - 8);
      g.fillStyle = '#ffd166';
      g.fillText(`🪙 ${gift.coins.toLocaleString('pt-BR')}`, cx, r.y + 154 * k);
    });
    g.restore();
  }

  private paintCustom(g: Ctx, c: CustomElement): void {
    g.save();
    g.globalAlpha = c.opacity;
    if (c.kind === 'image') {
      const img = c.src ? this.image(c.src) : null;
      if (img) {
        if (c.bgAlpha > 0) {
          g.fillStyle = rgba(c.bg, c.bgAlpha);
          rr(g, c.x, c.y, c.w, c.h, c.radius);
          g.fill();
        }
        g.save();
        rr(g, c.x, c.y, c.w, c.h, c.radius);
        g.clip();
        this.contain(g, img, c.x, c.y, c.w, c.h);
        g.restore();
        if (c.borderWidth > 0) {
          g.strokeStyle = c.border;
          g.lineWidth = c.borderWidth;
          rr(g, c.x, c.y, c.w, c.h, c.radius);
          g.stroke();
        }
      } else {
        g.strokeStyle = 'rgba(255,255,255,0.35)';
        g.setLineDash([12, 10]);
        g.lineWidth = 3;
        rr(g, c.x, c.y, c.w, c.h, c.radius);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = 'rgba(255,255,255,0.6)';
        g.font = `600 ${Math.min(32, c.h / 4)}px ${FONT}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(c.src ? 'carregando imagem…' : '🖼️ cole o link da imagem', c.x + c.w / 2, c.y + c.h / 2);
      }
    } else {
      this.paintBox(g, c);
      if (c.kind === 'text' && c.text) {
        const px = Math.min(c.h * 0.7, 400) * c.fontScale;
        fontFit(g, c.text, c.bold ? 900 : 500, px, c.w - 20);
        g.fillStyle = c.color;
        g.textBaseline = 'middle';
        g.textAlign = c.align;
        const tx = c.align === 'left' ? c.x + 12 : c.align === 'right' ? c.x + c.w - 12 : c.x + c.w / 2;
        g.fillText(c.text, tx, c.y + c.h / 2);
      }
    }
    g.restore();
  }

  private cover(g: Ctx, img: HTMLImageElement, x: number, y: number, w: number, h: number): void {
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const iw = img.naturalWidth * s;
    const ih = img.naturalHeight * s;
    g.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  }
  private contain(g: Ctx, img: HTMLImageElement, x: number, y: number, w: number, h: number): void {
    const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const iw = img.naturalWidth * s;
    const ih = img.naturalHeight * s;
    g.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  }

  /* ---------------------------------------------------------------- */
  /* Tabuleiro (moldura em cache)                                        */
  /* ---------------------------------------------------------------- */

  private layoutBoard(cols: number, rows: number, st: GameSettings): void {
    const be = st.layout.elements.board;
    const th = st.theme;
    const pad = 28;
    const cell = this.view3d
      ? Math.max(4, Math.floor((be.w - pad * 2) / cols))
      : Math.max(4, Math.floor(Math.min((be.w - pad * 2) / cols, (be.h - pad * 2) / rows)));
    const key = `${this.view3d}|${cols}x${rows}|${cell}|${be.radius}|${be.x}|${be.y}|${be.w}|${be.h}|${th.boardColor1}|${th.boardColor2}|${th.frameColor1}|${th.frameColor2}|${this.scale}`;
    if (key === this.boardKey && this.boardLayer) return;
    this.boardKey = key;
    this.cell = cell;
    const bw = this.view3d ? be.w - pad * 2 : cell * cols;
    const bh = this.view3d ? be.h - pad * 2 : cell * rows;
    this.vw = bw;
    this.vh = bh;
    this.bx = this.view3d ? be.x + pad : be.x + Math.floor((be.w - bw) / 2);
    this.by = this.view3d ? be.y + pad : be.y + Math.floor((be.h - bh) / 2);

    const cw = bw + pad * 2;
    const ch = bh + pad * 2;
    const c = document.createElement('canvas');
    c.width = Math.ceil(cw * this.scale);
    c.height = Math.ceil(ch * this.scale);
    const g = c.getContext('2d')!;
    g.scale(this.scale, this.scale);
    const R = be.radius + 22;
    // 1) brilho externo e sombra projetada
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.6)';
    g.shadowBlur = 12;
    g.shadowOffsetY = 4;
    g.fillStyle = '#0a0620';
    rr(g, 6, 6, cw - 12, ch - 12, R);
    g.fill();
    g.restore();
    // 2) anel metálico com degradê (cor1 → cor2) e luz vinda de cima/esquerda
    const fg = g.createLinearGradient(0, 0, cw, ch);
    fg.addColorStop(0, mix(th.frameColor1, '#ffffff', 0.35));
    fg.addColorStop(0.25, th.frameColor1);
    fg.addColorStop(0.55, mix(th.frameColor1, th.frameColor2, 0.5));
    fg.addColorStop(0.8, th.frameColor2);
    fg.addColorStop(1, mix(th.frameColor2, '#000000', 0.35));
    g.fillStyle = fg;
    rr(g, 4, 4, cw - 8, ch - 8, R);
    g.fill();
    // 3) chanfro: linha clara em cima/esquerda e escura embaixo/direita
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.beginPath();
    g.moveTo(10, ch * 0.55);
    g.arcTo(5, 5, cw * 0.6, 5, R);
    g.lineTo(cw * 0.6, 5);
    g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.beginPath();
    g.moveTo(cw - 6, ch * 0.45);
    g.arcTo(cw - 5, ch - 5, cw * 0.4, ch - 5, R);
    g.lineTo(cw * 0.4, ch - 5);
    g.stroke();
    // 4) canaleta escura entre o anel e o campo, com filete neon
    g.fillStyle = '#0b0724';
    rr(g, 12, 12, cw - 24, ch - 24, be.radius + 14);
    g.fill();
    g.strokeStyle = rgba(this.safeHex(th.frameColor2), 0.8);
    g.lineWidth = 2;
    rr(g, 15, 15, cw - 30, ch - 30, be.radius + 11);
    g.stroke();
    g.fillStyle = mix(th.boardColor1, '#000000', 0.45);
    rr(g, 19, 19, cw - 38, ch - 38, be.radius + 8);
    g.fill();
    g.save();
    rr(g, pad, pad, bw, bh, be.radius);
    g.clip();
    for (let y = 0; y < (this.view3d ? 0 : rows); y++) {
      for (let x = 0; x < cols; x++) {
        const px = pad + x * cell;
        const py = pad + y * cell;
        g.fillStyle = (x + y) % 2 === 0 ? th.boardColor1 : th.boardColor2;
        g.fillRect(px, py, cell, cell);
        // relevo de cada casa: luz em cima/esquerda, sombra embaixo/direita
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(px, py, cell, 2);
        g.fillRect(px, py, 2, cell);
        g.fillStyle = 'rgba(0,0,0,0.16)';
        g.fillRect(px, py + cell - 2, cell, 2);
        g.fillRect(px + cell - 2, py, 2, cell);
      }
    }
    // vinheta (bordas mais escuras) e brilho de vidro em cima
    const vg = g.createRadialGradient(pad + bw / 2, pad + bh / 2, Math.min(bw, bh) * 0.3, pad + bw / 2, pad + bh / 2, Math.max(bw, bh) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = vg;
    g.fillRect(pad, pad, bw, bh);
    const gl = g.createLinearGradient(0, pad, 0, pad + bh * 0.45);
    gl.addColorStop(0, 'rgba(255,255,255,0.10)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl;
    g.fillRect(pad, pad, bw, bh * 0.45);
    g.restore();
    // sombra interna do campo (profundidade)
    g.save();
    rr(g, pad, pad, bw, bh, be.radius);
    g.clip();
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 10;
    rr(g, pad - 2, pad - 2, bw + 4, bh + 4, be.radius + 2);
    g.stroke();
    g.restore();
    // parafusos/joias nos 4 cantos
    for (const [sx, sy] of [[14, 14], [cw - 14, 14], [14, ch - 14], [cw - 14, ch - 14]] as const) {
      const sp = this.sphereCanvas(mix(th.frameColor2, '#ffffff', 0.25), 30);
      g.drawImage(sp, sx - 10, sy - 10, 20, 20);
    }
    this.boardLayer = c;
  }

  private drawBoard(ctx: Ctx, s: GameSession, be: LayoutElement): void {
    const e = s.engine;
    const pad = 28;
    ctx.globalAlpha = be.opacity;
    if (this.boardLayer) ctx.drawImage(this.boardLayer, this.bx - pad, this.by - pad, this.boardLayer.width / this.scale, this.boardLayer.height / this.scale);

    if (this.view3d) {
      this.scene3d.draw(this, ctx, s, { x: this.bx, y: this.by, w: this.vw, h: this.vh }, be.radius);
      if (e.phase === 'ended') this.drawEnded(ctx, s);
      else if (e.phase === 'gameover') this.drawGameOver(ctx, s);
      else if (e.readyLeft > 0) this.drawReady(ctx, s);
      ctx.globalAlpha = 1;
      return;
    }
    const cell = this.cell;
    const t = s.now / 1000;
    for (const a of e.apples) {
      const cx = this.bx + (a.x + 0.5) * cell;
      const cy = this.by + (a.y + 0.5) * cell;
      if (a.kind === 'golden') this.drawGolden(ctx, cx, cy, cell, t);
      else this.drawApple(ctx, cx, cy, cell, t, e.settings.theme.appleColor);
    }
    this.drawBombs(ctx, s);
    this.drawSnake(ctx, s);

    if (e.phase === 'ended') this.drawEnded(ctx, s);
    else if (e.phase === 'gameover') this.drawGameOver(ctx, s);
    else if (e.readyLeft > 0) this.drawReady(ctx, s);
    ctx.globalAlpha = 1;
  }

  drawApple(ctx: Ctx, cx: number, cy: number, cell: number, t: number, color: string): void {
    const size = Math.ceil(cell * 1.1);
    const sp = this.sprite(`apple|${color}|${size}`, size, size, (g) => {
      const r = cell * 0.36;
      const mx = size / 2;
      const my = size / 2 + r * 0.1;
      const gr = g.createRadialGradient(mx - r * 0.3, my - r * 0.3, r * 0.1, mx, my, r);
      gr.addColorStop(0, mix(color, '#ffffff', 0.5));
      gr.addColorStop(1, color);
      g.fillStyle = gr;
      g.beginPath();
      g.arc(mx, my, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#4cd964';
      g.beginPath();
      g.ellipse(mx + r * 0.35, my - r * 0.95, r * 0.35, r * 0.18, -0.6, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#7a4a2a';
      g.lineWidth = Math.max(2, cell * 0.04);
      g.beginPath();
      g.moveTo(mx, my - r * 0.78);
      g.lineTo(mx + r * 0.05, my - r * 1.13);
      g.stroke();
    });
    const pulse = 1 + Math.sin(t * 5 + cx) * 0.05;
    const w = sp.w * pulse;
    ctx.drawImage(sp.canvas, cx - w / 2, cy - w / 2, w, w);
  }

  drawGolden(ctx: Ctx, cx: number, cy: number, cell: number, t: number): void {
    const size = Math.ceil(cell * 2);
    const halo = this.sprite(`halo|${size}`, size, size, (g) => {
      const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      gr.addColorStop(0, 'rgba(255,214,64,0.55)');
      gr.addColorStop(1, 'rgba(255,214,64,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, size, size);
    });
    const pulse = 1 + Math.sin(t * 6) * 0.1;
    const hw = halo.w * 0.8 * pulse;

    const r = cell * 0.4 * pulse;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 1.4);
    ctx.fillStyle = '#ffd23f';
    ctx.strokeStyle = '#fff4b0';
    ctx.lineWidth = Math.max(2, cell * 0.05);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.48;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawBombs(ctx: Ctx, s: GameSession): void {
    const t = s.now / 1000;
    for (const b of s.engine.bombs) this.drawBombAt(ctx, b, this.bx + (b.x + 0.5) * this.cell, this.by + (b.y + 0.5) * this.cell, this.cell, t);
  }

  drawBombAt(ctx: Ctx, b: { x: number; y: number; life: number }, cx: number, cy: number, cell: number, t: number): void {
    const size = Math.max(8, Math.ceil(cell * 1.3 / 4) * 4);
    const dying = b.life < 3000;
    const blink = dying && Math.floor(t * 8) % 2 === 0;
    const sp = this.sprite(`bomb|${blink ? 1 : 0}|${size}`, size, size, (g) => {
      const r = cell * 0.36;
      const mx = size / 2;
      const my = size / 2 + r * 0.25;
      const gr = g.createRadialGradient(mx - r * 0.3, my - r * 0.3, r * 0.1, mx, my, r);
      gr.addColorStop(0, blink ? '#ff8fab' : '#6b6b85');
      gr.addColorStop(1, blink ? '#ff3d71' : '#14141f');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(mx, my, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#d9b27a';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(mx + r * 0.3, my - r * 0.8);
      g.quadraticCurveTo(mx + r * 0.7, my - r * 1.3, mx + r * 0.5, my - r * 1.5);
      g.stroke();
    });
    ctx.drawImage(sp.canvas, cx - sp.w / 2, cy - sp.h / 2 + 2, sp.w, sp.h);
    // pavio piscando
    const r = cell * 0.36;
    ctx.fillStyle = Math.floor(t * 10) % 2 === 0 ? '#ffd166' : '#ff7a3d';
    ctx.beginPath();
    ctx.arc(cx + r * 0.5, cy + r * 0.25 - r * 1.5 + 2, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawSnake(ctx: Ctx, s: GameSession): void {
    const e = s.engine;
    const cell = this.cell;
    const a = e.phase === 'playing' ? e.alpha : 1;
    const pts = e.snake.map((p, i) => {
      const prev = e.prevSnake[i] ?? p;
      return {
        x: this.bx + (prev.x + (p.x - prev.x) * a + 0.5) * cell,
        y: this.by + (prev.y + (p.y - prev.y) * a + 0.5) * cell,
      };
    });
    if (pts.length === 0) return;
    const head = pts[0]!;
    const tail = pts[pts.length - 1]!;
    const dead = e.phase === 'gameover';

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const th = e.settings.theme;
    const [c1, c2] = dead ? ['#8a8aa8', '#55557a'] : e.speedLeft > 0 ? ['#ffe66d', '#ff9f1c'] : [th.snakeColor, th.snakeColor2];
    const n = pts.length;
    const segColor = (i: number) => mix(c1, c2, n <= 1 ? 0 : i / (n - 1));

    if (th.snakeStyle === 'blocks') {
      const sz = cell * 0.88;
      for (let i = n - 1; i >= 0; i--) {
        const p = pts[i]!;
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        rr(ctx, p.x - sz / 2, p.y - sz / 2 + 4, sz, sz, cell * 0.14);
        ctx.fill();
        ctx.fillStyle = segColor(i);
        rr(ctx, p.x - sz / 2, p.y - sz / 2, sz, sz, cell * 0.14);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.2)';
        rr(ctx, p.x - sz / 2 + 3, p.y - sz / 2 + 3, sz - 6, sz * 0.3, cell * 0.1);
        ctx.fill();
      }
    } else if (th.snakeStyle === 'dots') {
      for (let i = n - 1; i >= 0; i--) {
        const p = pts[i]!;
        const r = cell * (0.4 - 0.1 * (n <= 1 ? 0 : i / (n - 1)));
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.arc(p.x, p.y + 3, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = segColor(i);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.beginPath();
        ctx.arc(p.x - r * 0.3, p.y - r * 0.3, r * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (th.snakeStyle === 'neon') {
      // brilho feito com um traço largo e translúcido (sem shadowBlur, que é pesado)
      ctx.strokeStyle = rgba(this.safeHex(c1), 0.22);
      ctx.lineWidth = cell * 0.78;
      this.strokePath(ctx, pts);
      ctx.strokeStyle = rgba(this.safeHex(c1), 0.35);
      ctx.lineWidth = cell * 0.52;
      this.strokePath(ctx, pts);
      const grad = ctx.createLinearGradient(head.x, head.y, tail.x + 0.01, tail.y + 0.01);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.strokeStyle = grad;
      ctx.lineWidth = cell * 0.34;
      this.strokePath(ctx, pts);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = cell * 0.1;
      this.strokePath(ctx, pts);
    } else {
      this.drawSnake3D(ctx, pts, cell, c1, c2, s.now, e.dir, dead);
    }

    if (e.shieldLeft > 0 && !dead) {
      const pulse = 0.5 + Math.sin(s.now / 160) * 0.5;
      ctx.strokeStyle = `rgba(79,227,255,${0.55 + pulse * 0.35})`;
      ctx.lineWidth = Math.max(3, cell * 0.08);
      ctx.beginPath();
      ctx.arc(head.x, head.y, cell * (0.62 + pulse * 0.06), 0, Math.PI * 2);
      ctx.stroke();
    }

    const hr = cell * 0.46;
    const real = th.snakeStyle !== 'blocks' && th.snakeStyle !== 'dots' && th.snakeStyle !== 'neon';
    const headColor = dead ? '#9a9ab8' : e.speedLeft > 0 ? '#ffd23f' : real ? c1 : mix(th.snakeColor, '#ffffff', 0.35);
    if (real) {
      const sp = this.sphere(headColor, cell);
      ctx.drawImage(sp.canvas, head.x - hr * 1.12, head.y - hr * 1.05, hr * 2.24, hr * 2.1);
    } else {
      ctx.fillStyle = headColor;
      ctx.beginPath();
      ctx.arc(head.x, head.y, hr, 0, Math.PI * 2);
      ctx.fill();
    }
    const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[e.dir];
    const px = -d[1]!;
    const py = d[0]!;
    for (const side of [-1, 1]) {
      const ex = head.x + d[0]! * hr * 0.35 + px * side * hr * 0.42;
      const ey = head.y + d[1]! * hr * 0.35 + py * side * hr * 0.42;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex, ey, hr * 0.27, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#16102e';
      if (dead) {
        ctx.font = `800 ${Math.round(hr * 0.5)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('×', ex, ey);
      } else {
        ctx.beginPath();
        ctx.arc(ex + d[0]! * hr * 0.1, ey + d[1]! * hr * 0.1, hr * 0.13, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** Esfera com luz de cima/esquerda (dá volume 3D); em cache por cor e tamanho. */
  sphere(rawColor: string, cell: number): Sprite {
    const color = this.safeHex(rawColor);
    const d = Math.max(8, Math.round(cell));
    return this.sprite(`sph|${color}|${d}`, d, d, (g) => {
      const r = d / 2;
      const gr = g.createRadialGradient(r * 0.7, r * 0.6, r * 0.08, r, r, r);
      gr.addColorStop(0, mix(color, '#ffffff', 0.7));
      gr.addColorStop(0.25, mix(color, '#ffffff', 0.2));
      gr.addColorStop(0.7, color);
      gr.addColorStop(1, mix(color, '#000000', 0.55));
      g.fillStyle = gr;
      g.beginPath();
      g.arc(r, r, r * 0.98, 0, Math.PI * 2);
      g.fill();
    });
  }

  /** Esfera pequena desenhada direto num canvas (joias da moldura). */
  private sphereCanvas(color: string, d: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = d;
    const g = c.getContext('2d')!;
    const col = this.safeHex(color);
    const rad = d / 2;
    const gr = g.createRadialGradient(rad * 0.7, rad * 0.6, rad * 0.08, rad, rad, rad);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.3, mix(col, '#ffffff', 0.3));
    gr.addColorStop(0.75, col);
    gr.addColorStop(1, mix(col, '#000000', 0.6));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(rad, rad, rad * 0.97, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  softShadow(cell: number): Sprite {
    const d = Math.max(8, Math.round(cell));
    return this.sprite(`shd|${d}`, d, d, (g) => {
      const r = d / 2;
      const gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, 'rgba(0,0,0,0.55)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, d, d);
    });
  }

  /** Corpo "3D": esferas sombreadas ao longo do caminho, afinando até a cauda, com sombra no chão, manchas e língua. */
  private drawSnake3D(ctx: Ctx, pts: { x: number; y: number }[], cell: number, c1: string, c2: string, now: number, dir: string, dead: boolean): void {
    const step = Math.max(1.5, cell * 0.09);
    const samples: { x: number; y: number }[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.round(len / step));
      for (let k = 0; k < n; k++) samples.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
    samples.push(pts[pts.length - 1]!);
    const N = samples.length;
    const STEPS = 12;
    const colors = Array.from({ length: STEPS }, (_, k) => mix(c1, c2, k / (STEPS - 1)));
    const rad = (i: number) => cell * (0.42 - 0.16 * Math.pow(N <= 1 ? 0 : i / (N - 1), 1.6));

    // sombra no tabuleiro
    const sh = this.softShadow(cell);
    ctx.globalAlpha = 0.55;
    for (let i = N - 1; i >= 0; i -= 4) {
      const p = samples[i]!;
      const r = rad(i) * 1.35;
      ctx.drawImage(sh.canvas, p.x - r + cell * 0.08, p.y - r + cell * 0.16, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    // língua (sai de tempos em tempos)
    if (!dead && now % 2400 < 380 && N > 0) {
      const d = ({ up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as Record<string, number[]>)[dir] ?? [1, 0];
      const h = samples[0]!;
      const out = cell * (0.55 + 0.12 * Math.sin(now / 30));
      const tx = h.x + d[0]! * out;
      const ty = h.y + d[1]! * out;
      ctx.strokeStyle = '#ff3b5c';
      ctx.lineWidth = Math.max(2, cell * 0.06);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(tx, ty);
      ctx.lineTo(tx + d[0]! * cell * 0.12 - d[1]! * cell * 0.1, ty + d[1]! * cell * 0.12 + d[0]! * cell * 0.1);
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx + d[0]! * cell * 0.12 + d[1]! * cell * 0.1, ty + d[1]! * cell * 0.12 - d[0]! * cell * 0.1);
      ctx.stroke();
    }
    // corpo como um tubo sombreado (camadas: sombra, cor, luz, brilho) — liso, sem "anéis"
    const head = pts[0]!;
    const tail = pts[pts.length - 1]!;
    const grad = (a: string, b: string) => {
      const g = ctx.createLinearGradient(head.x, head.y, tail.x + 0.01, tail.y + 0.01);
      g.addColorStop(0, a);
      g.addColorStop(1, b);
      return g;
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = grad(mix(this.safeHex(c1), '#000000', 0.5), mix(this.safeHex(c2), '#000000', 0.5));
    ctx.lineWidth = cell * 0.8;
    this.strokePath(ctx, pts);
    ctx.strokeStyle = grad(c1, c2);
    ctx.lineWidth = cell * 0.66;
    this.strokePath(ctx, pts, -cell * 0.02, -cell * 0.03);
    ctx.strokeStyle = grad(mix(this.safeHex(c1), '#ffffff', 0.35), mix(this.safeHex(c2), '#ffffff', 0.3));
    ctx.lineWidth = cell * 0.34;
    this.strokePath(ctx, pts, -cell * 0.07, -cell * 0.09);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = cell * 0.1;
    this.strokePath(ctx, pts, -cell * 0.11, -cell * 0.14);
    // manchas nas costas (padrão de cobra)
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    const every = Math.max(4, Math.round((cell * 0.9) / step));
    for (let i = every; i < N - 2; i += every) {
      const p = samples[i]!;
      const r = rad(i) * 0.34;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r * 1.3, r, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** `mix` devolve rgb(); o brilho neon precisa de #rrggbb: converte quando preciso. */
  safeHex(c: string): string {
    if (c.startsWith('#')) return c;
    const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(c);
    if (!m) return '#7dffb2';
    return '#' + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('');
  }

  private strokePath(ctx: Ctx, pts: { x: number; y: number }[], ox = 0, oy = 0): void {
    ctx.beginPath();
    const n = pts.length;
    ctx.moveTo(pts[0]!.x + ox, pts[0]!.y + oy);
    if (n === 1) ctx.lineTo(pts[0]!.x + ox + 0.01, pts[0]!.y + oy);
    // Curvas suaves nas viradas (em vez de cantos retos de robô): passa pelo meio de cada trecho.
    for (let i = 1; i < n - 1; i++) {
      const p = pts[i]!;
      const q = pts[i + 1]!;
      ctx.quadraticCurveTo(p.x + ox, p.y + oy, (p.x + q.x) / 2 + ox, (p.y + q.y) / 2 + oy);
    }
    if (n > 1) ctx.lineTo(pts[n - 1]!.x + ox, pts[n - 1]!.y + oy);
    ctx.stroke();
  }

  /* ---------------------------------------------------------------- */
  /* Mensagens dentro do tabuleiro                                       */
  /* ---------------------------------------------------------------- */

  private boardBox(s: GameSession): { x: number; y: number; w: number; h: number; cx: number; cy: number; u: number } {
    const e = s.engine;
    const w = this.view3d ? this.vw : this.cell * e.cols;
    const h = this.view3d ? this.vh : this.cell * e.rows;
    return { x: this.bx, y: this.by, w, h, cx: this.bx + w / 2, cy: this.by + h / 2, u: Math.min(1, w / 900) };
  }

  /** Texto com contorno escuro (legível sobre qualquer fundo, sem sombra pesada). */
  private outlined(ctx: Ctx, text: string, x: number, y: number, fill: string, px: number, weight = 900): void {
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, px * 0.14);
    ctx.strokeStyle = 'rgba(8,4,28,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  private drawReady(ctx: Ctx, s: GameSession): void {
    const e = s.engine;
    const b = this.boardBox(s);
    ctx.fillStyle = 'rgba(8,4,28,0.5)';
    rr(ctx, b.x, b.y, b.w, b.h, 18);
    ctx.fill();
    const secs = Math.ceil(e.readyLeft / 1000);
    const frac = (e.readyLeft % 1000) / 1000;
    const scale = 0.85 + (1 - frac) * 0.3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    this.outlined(ctx, 'PREPARE-SE!', b.cx, b.cy - 190 * b.u, '#ffffff', 64 * b.u);
    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.scale(scale, scale);
    this.outlined(ctx, String(secs), 0, 0, '#ffd166', 260 * b.u);
    ctx.restore();
    ctx.textAlign = 'center';
    this.outlined(ctx, 'Comente a direção para guiar a cobra!', b.cx, b.cy + 190 * b.u, '#9be7ff', 34 * b.u, 700);
  }

  private drawEnded(ctx: Ctx, s: GameSession): void {
    const e = s.engine;
    const b = this.boardBox(s);
    const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
    g.addColorStop(0, 'rgba(40,10,90,0.94)');
    g.addColorStop(1, 'rgba(5,5,30,0.96)');
    ctx.fillStyle = g;
    rr(ctx, b.x, b.y, b.w, b.h, 18);
    ctx.fill();
    const img = this.image('/gifts/lion.png');
    const bob = Math.sin(s.now / 400) * 10;
    if (img) ctx.drawImage(img, b.cx - 130 * b.u, b.cy - 380 * b.u + bob, 260 * b.u, 260 * b.u);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    this.outlined(ctx, '🦁 LIVE ENCERRADA', b.cx, b.cy - 60 * b.u, '#e8d9ff', 84 * b.u);
    this.outlined(ctx, `Leão enviado por ${e.endedBy ?? '???'}`, b.cx, b.cy + 30 * b.u, '#9be7ff', 42 * b.u, 700);
    this.outlined(ctx, `${e.score} pontos • recorde ${e.record}`, b.cx, b.cy + 120 * b.u, '#ffd166', 54 * b.u, 800);
    this.outlined(ctx, 'Obrigado por assistir!', b.cx, b.cy + 200 * b.u, '#e8e6ff', 34 * b.u, 600);
  }

  private drawGameOver(ctx: Ctx, s: GameSession): void {
    const e = s.engine;
    const b = this.boardBox(s);
    ctx.fillStyle = 'rgba(8,4,28,0.72)';
    rr(ctx, b.x, b.y, b.w, b.h, 18);
    ctx.fill();
    const pop = easeOutBack(Math.min(1, (5000 - e.gameOverLeft) / 350));
    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.scale(Math.max(0.01, pop), Math.max(0.01, pop));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const u = b.u;
    this.outlined(ctx, e.won ? '🏆 ZEROU O JOGO!' : 'GAME OVER', 0, -150 * u, e.won ? '#ffd166' : '#ff4f6d', (e.won ? 84 : 100) * u);
    this.outlined(ctx, `${e.lastScore} pontos`, 0, -40 * u, '#ffd166', 64 * u, 800);
    this.outlined(ctx, e.won ? 'Tabuleiro 100% preenchido!' : `Tamanho final: ${Math.max(e.size, 3)}`, 0, 28 * u, '#e8e6ff', 36 * u, 700);
    if (e.lastWasRecord && e.lastScore > 0) {
      const p = 1 + Math.sin(s.now / 140) * 0.06;
      ctx.save();
      ctx.scale(p, p);
      this.outlined(ctx, '🏆 NOVO RECORDE!', 0, 100 * u, '#7dffb2', 44 * u, 800);
      ctx.restore();
    }
    this.outlined(ctx, `Reiniciando em ${Math.max(1, Math.ceil(e.gameOverLeft / 1000))}…`, 0, 190 * u, '#9be7ff', 36 * u, 700);
    ctx.restore();
  }

  /* ---------------------------------------------------------------- */
  /* Partes dinâmicas dos elementos                                      */
  /* ---------------------------------------------------------------- */

  private dynStats(ctx: Ctx, s: GameSession, E: GameSettings['layout']['elements']): void {
    const e = s.engine;
    const items: [LayoutElement, string][] = [
      [E.statPoints, String(e.score)],
      [E.statSize, String(e.size)],
      [E.statRecord, String(e.record)],
      [E.statTime, fmtTime(e.roundTime)],
    ];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [el, value] of items) {
      if (!el.visible) continue;
      ctx.globalAlpha = el.opacity;
      fontFit(ctx, value, 800, el.h * 0.52 * el.fontScale, el.w - 24);
      ctx.fillStyle = el.color;
      ctx.fillText(value, el.x + el.w / 2, el.y + el.h * (el.text ? 0.68 : 0.5));
    }
    ctx.globalAlpha = 1;
  }

  private dynStatusRow(ctx: Ctx, s: GameSession, E: GameSettings['layout']['elements']): void {
    const e = s.engine;
    if (E.lives.visible) {
      let hearts = '';
      for (let i = 0; i < MAX_LIVES; i++) hearts += i < e.lives ? '❤️' : '🖤';
      ctx.globalAlpha = E.lives.opacity;
      this.putText(ctx, hearts, 700, E.lives.h * 0.76 * E.lives.fontScale, E.lives.color, E.lives.x + 8, E.lives.y + E.lives.h / 2, E.lives.w, 'left');
    }
    if (E.status.visible) {
      const mid: string[] = [];
      if (e.shieldLeft > 0) mid.push(`🛡️ ${Math.ceil(e.shieldLeft / 1000)}s`);
      if (e.speedLeft > 0) mid.push(`⚡ ${Math.ceil(e.speedLeft / 1000)}s`);
      let text = '';
      let color = E.status.color;
      if (mid.length) text = mid.join('   ');
      else if (e.settings.autopilot !== 'off') {
        text = e.settings.autopilot === 'full' ? '🤖 piloto automático' : '🤖 anti-batida';
        color = '#c9c4ee';
      }
      ctx.globalAlpha = E.status.opacity;
      this.putText(ctx, text, 700, E.status.h * 0.7 * E.status.fontScale, color, E.status.x, E.status.y + E.status.h / 2, E.status.w, 'center');
    }
    if (E.golden.visible) {
      ctx.globalAlpha = E.golden.opacity;
      this.putText(ctx, `⭐ dourada em ${e.likesToGolden} likes`, 700, E.golden.h * 0.7 * E.golden.fontScale, E.golden.color, E.golden.x, E.golden.y + E.golden.h / 2, E.golden.w - 8, 'right');
    }
    ctx.globalAlpha = 1;
  }

  /** O cartão do último presente recebido pisca por 1,5 s. */
  private dynGiftFlash(ctx: Ctx, s: GameSession, e: LayoutElement): void {
    const f = s.giftFlash;
    if (!f || !f.id) return;
    const flash = Math.max(0, 1 - (s.now - f.at) / 1500);
    if (flash <= 0) return;
    const i = GIFTS.findIndex((g) => g.id === f.id);
    if (i < 0) return;
    const r = this.giftRect(e, i);
    const accent = giftAccent(GIFTS[i]!);
    ctx.globalAlpha = e.opacity;
    ctx.fillStyle = rgba(accent, 0.38 * flash);
    rr(ctx, r.x, r.y, r.w, r.h, e.radius);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3 + 5 * flash;
    rr(ctx, r.x, r.y, r.w, r.h, e.radius);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private dynRanking(ctx: Ctx, s: GameSession, e: LayoutElement): void {
    const k = Math.min(e.h / 224, e.w / 490) * e.fontScale;
    const kb = Math.min(e.h / 224, e.w / 490);
    const rowH = (e.h - 56 * kb) / 5;
    const top = e.y + 56 * kb;
    const board = s.engine.leaderboard(5);
    const medals = ['🥇', '🥈', '🥉', '4º', '5º'];
    ctx.globalAlpha = e.opacity;
    ctx.textBaseline = 'middle';
    if (board.length === 0) {
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = `600 ${22 * k}px ${FONT}`;
      ctx.fillText('Mande um presente', e.x + 24 * kb, top + rowH * 1.2);
      ctx.fillText('para aparecer aqui!', e.x + 24 * kb, top + rowH * 2.2);
    }
    board.forEach((b, i) => {
      const ry = top + i * rowH + rowH / 2;
      this.putText(ctx, medals[i]!, 700, 24 * k, '#ffffff', e.x + 24 * kb, ry, 60 * kb, 'left');
      ctx.textAlign = 'left';
      ctx.font = `700 ${23 * k}px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fit(ctx, b.user, e.w - 190 * kb), e.x + 84 * kb, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = e.color;
      ctx.fillText(`${b.points}`, e.x + e.w - 24 * kb, ry);
    });
    ctx.globalAlpha = 1;
  }

  private dynEvents(ctx: Ctx, s: GameSession, e: LayoutElement): void {
    const k = Math.min(e.h / 224, e.w / 490) * e.fontScale;
    const kb = Math.min(e.h / 224, e.w / 490);
    const rowH = (e.h - 56 * kb) / 5;
    const top = e.y + 56 * kb;
    const items = s.feed.slice(-5);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    items.forEach((f, i) => {
      const age = s.now - f.at;
      const fadeIn = Math.min(1, age / 250);
      const ry = top + i * rowH + rowH / 2;
      ctx.globalAlpha = e.opacity * fadeIn * (i === items.length - 1 ? 1 : 0.55 + 0.45 * ((i + 1) / items.length));
      const dx = (1 - fadeIn) * 30;
      this.putText(ctx, f.icon, 600, 22 * k, '#ffffff', e.x + 22 * kb + dx, ry, 40 * kb, 'left');
      ctx.font = `800 ${21 * k}px ${FONT}`;
      ctx.fillStyle = f.color;
      const nameFit = fit(ctx, f.user, 150 * kb);
      ctx.fillText(nameFit, e.x + 62 * kb + dx, ry);
      const nameW = ctx.measureText(nameFit).width;
      ctx.font = `500 ${19 * k}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.fillText(fit(ctx, f.text, e.w - 62 * kb - nameW - 40 * kb), e.x + 62 * kb + nameW + 8 * kb + dx, ry);
    });
    if (items.length === 0) {
      ctx.globalAlpha = e.opacity;
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = `600 ${22 * k}px ${FONT}`;
      ctx.fillText('Nada por aqui ainda…', e.x + 24 * kb, top + rowH * 1.2);
    }
    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------- */
  /* Partículas, alertas, avisos                                        */
  /* ---------------------------------------------------------------- */

  private drawParticles(ctx: Ctx, s: GameSession): void {
    for (const p of s.particles) {
      const k = 1 - p.life / p.max;
      ctx.globalAlpha = Math.max(0, k);
      ctx.fillStyle = p.color;
      const sz = p.size * (0.4 + k * 0.6);
      ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
    }
    ctx.globalAlpha = 1;
  }

  /** Alerta num lugar FIXO (definido no editor): só aparece/some com fade. */
  private drawAlert(ctx: Ctx, alert: AlertItem | null, now: number, e: LayoutElement): void {
    if (!alert) return;
    const age = now - alert.startedAt;
    const fade = 250;
    const alpha = Math.min(1, age / fade) * Math.min(1, Math.max(0, (alert.duration - age) / fade));
    if (alpha <= 0) return;

    const colors: Record<AlertItem['kind'], [string, string]> = {
      gift: ['#7dffb2', '#18c99b'],
      big: ['#ffb300', '#ff3d71'],
      follow: ['#4fe3ff', '#2d8cff'],
      golden: ['#ffd23f', '#ff9f1c'],
      effect: ['#b693ff', '#00d4ff'],
      save: ['#2d8cff', '#18c99b'],
      bomb: ['#ff8fab', '#ff3d71'],
      end: ['#c9b6ff', '#7c4dff'],
    };
    const [c1, c2] = colors[alert.kind];
    const { w, h } = e;
    const k = Math.min(w / 960, h / 176);
    const fs = e.fontScale;
    // entra deslizando com um quique e sai suave
    const tin = Math.min(1, age / 450);
    const tout = Math.min(1, Math.max(0, (age - (alert.duration - 300)) / 300));
    const x = e.x + (1 - easeOutBack(tin)) * -(w + 80) + tout * (w + 80) * 0.35;
    const y = e.y;
    const border = ctx.createLinearGradient(x, y, x + w, y);
    border.addColorStop(0, c1);
    border.addColorStop(1, c2);

    ctx.save();
    ctx.globalAlpha = alpha * e.opacity;
    // cartão de vidro em cache (sombra, degradê, brilho e borda)
    const pad = 24;
    const card = this.sprite(`acard|${alert.kind}|${Math.round(w)}|${Math.round(h)}`, w + pad * 2, h + pad * 2, (g) => {
      this.paintGlass(g, pad, pad, w, h, e.radius, c1, e.bg, Math.max(0.78, e.bgAlpha), Math.max(3, e.borderWidth));
      // faixa de cor no topo do cartão
      const bar = g.createLinearGradient(pad, 0, pad + w, 0);
      bar.addColorStop(0, c1);
      bar.addColorStop(1, c2);
      g.save();
      rr(g, pad, pad, w, h, e.radius);
      g.clip();
      g.fillStyle = bar;
      g.fillRect(pad, pad, w, 7 * k);
      g.restore();
    });
    ctx.drawImage(card.canvas, x - pad, y - pad, card.w, card.h);

    // reflexo que passa pelo cartão logo depois de entrar
    const sweep = (age - 450) / 700;
    if (sweep > 0 && sweep < 1) {
      ctx.save();
      rr(ctx, x, y, w, h, e.radius);
      ctx.clip();
      const sx = x - 200 + sweep * (w + 400);
      const sg = ctx.createLinearGradient(sx - 70, 0, sx + 70, 0);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(255,255,255,0.28)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(sx - 70, y);
      ctx.lineTo(sx + 70, y);
      ctx.lineTo(sx + 10, y + h);
      ctx.lineTo(sx - 130, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // medalhão com a arte do presente (cresce com quique)
    const cx = x + 100 * k;
    const cy = y + h / 2 - 4 * k;
    const pop = easeOutBack(Math.min(1, Math.max(0, (age - 150) / 450)));
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.arc(cx, cy, 70 * k * pop, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 4 * k;
    ctx.stroke();
    const img = alert.image ? this.image(alert.image) : null;
    const is = 118 * k * pop;
    if (img) ctx.drawImage(img, cx - is / 2, cy - is / 2, is, is);
    else this.putText(ctx, alert.emoji, 800, 72 * k * pop, '#ffffff', cx - 50 * k, cy + 4 * k, 100 * k, 'center');

    // textos
    const tx = x + 200 * k;
    const tw = w - 230 * k;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    fontFit(ctx, alert.title, 900, 40 * k * fs, tw);
    ctx.fillStyle = e.color;
    ctx.fillText(alert.title, tx, y + 56 * k);
    ctx.font = `800 ${32 * k * fs}px ${FONT}`;
    const label = fit(ctx, alert.subtitle, w - 270 * k);
    const pw = ctx.measureText(label).width + 40 * k;
    const pill = ctx.createLinearGradient(tx, 0, tx + pw, 0);
    pill.addColorStop(0, c1);
    pill.addColorStop(1, c2);
    ctx.fillStyle = pill;
    rr(ctx, tx, y + 88 * k, pw, 50 * k * fs, 25 * k * fs);
    ctx.fill();
    ctx.fillStyle = '#10082e';
    ctx.fillText(label, tx + 20 * k, y + 88 * k + 25 * k * fs + 1);

    const frac = Math.max(0, Math.min(1, 1 - age / alert.duration));
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    rr(ctx, x + 36 * k, y + h - 18 * k, w - 72 * k, 6 * k, 3 * k);
    ctx.fill();
    ctx.fillStyle = border;
    rr(ctx, x + 36 * k, y + h - 18 * k, Math.max(6 * k, (w - 72 * k) * frac), 6 * k, 3 * k);
    ctx.fill();
    ctx.restore();
  }

  private drawWarning(ctx: Ctx, text: string): void {
    ctx.save();
    ctx.fillStyle = 'rgba(200,30,60,0.92)';
    rr(ctx, 40, H - 70, W - 80, 52, 16);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `700 26px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fit(ctx, '⚠ ' + text, W - 120), W / 2, H - 44);
    ctx.restore();
  }
}
