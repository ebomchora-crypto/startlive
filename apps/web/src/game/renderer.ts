import { DEFAULT_THEME, GIFTS, MAX_LIVES, LIKES_PER_GOLDEN, type Theme } from '@startlive/shared';
import type { AlertItem, GameSession } from './session';

export const W = 1080;
export const H = 1920;

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, "Apple Color Emoji", "Noto Color Emoji", sans-serif';

const BOARD_AREA = { x: 40, y: 318, w: 1000, h: 1072 };
const VOTE_Y = 1430;
const PANEL_Y = 1582;

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function hexRgb(h: string): [number, number, number] {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
/** Mistura duas cores #rrggbb (t=0 → a, t=1 → b). */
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

function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export interface RenderInfo {
  /** Texto de aviso (ex.: desconectado do worker). */
  warning?: string | null;
}

export class OverlayRenderer {
  private bg: HTMLCanvasElement;
  private boardLayer: HTMLCanvasElement | null = null;
  private boardKey = '';
  private cell = 0;
  private bx = 0;
  private by = 0;

  private themeKey = '';
  private themeSnapshot: Theme = DEFAULT_THEME;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.bg = this.makeBackground(DEFAULT_THEME);
  }

  /** Recria as camadas estáticas quando o tema muda no painel. */
  private applyTheme(th: Theme): void {
    const key = JSON.stringify([th.bgColor1, th.bgColor2, th.boardColor1, th.boardColor2, th.frameColor1, th.frameColor2]);
    if (key === this.themeKey) return;
    this.themeKey = key;
    this.themeSnapshot = th;
    this.bg = this.makeBackground(th);
    this.boardLayer = null;
  }

  /** Posição do canvas de uma célula do tabuleiro (para partículas). */
  cellCenter = (x: number, y: number) => ({
    x: this.bx + (x + 0.5) * this.cell,
    y: this.by + (y + 0.5) * this.cell,
  });

  /* ---------------------------------------------------------------- */

  render(s: GameSession, info: RenderInfo = {}): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const e = s.engine;
    this.applyTheme(e.settings.theme);
    this.layout(e.cols, e.rows);
    s.cellCenter = this.cellCenter;

    ctx.save();
    ctx.drawImage(this.bg, 0, 0);

    // Tela FIXA: sem tremor nem deslocamento, para o enquadramento no OBS nunca mudar.

    this.drawHeader(ctx, s);
    this.drawStatusRow(ctx, s);
    this.drawBoard(ctx, s);
    this.drawVotes(ctx, s);
    this.drawPanels(ctx, s);
    this.drawParticles(ctx, s);
    this.drawAlert(ctx, s.currentAlert, s.now);
    ctx.restore();

    if (info.warning) this.drawWarning(ctx, info.warning);
  }

  /* ---------------------------------------------------------------- */
  /* Camadas estáticas                                                   */
  /* ---------------------------------------------------------------- */

  private makeBackground(th: Theme): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, th.bgColor1);
    grad.addColorStop(0.5, mix(th.bgColor1, th.bgColor2, 0.55));
    grad.addColorStop(1, th.bgColor2);
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    // brilhos suaves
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
    return c;
  }

  private layout(cols: number, rows: number): void {
    const key = `${cols}x${rows}`;
    if (key === this.boardKey && this.boardLayer) return;
    this.boardKey = key;
    this.cell = Math.floor(Math.min(BOARD_AREA.w / cols, BOARD_AREA.h / rows));
    const bw = this.cell * cols;
    const bh = this.cell * rows;
    this.bx = BOARD_AREA.x + Math.floor((BOARD_AREA.w - bw) / 2);
    this.by = BOARD_AREA.y + Math.floor((BOARD_AREA.h - bh) / 2);

    const pad = 18;
    const c = document.createElement('canvas');
    c.width = bw + pad * 2;
    c.height = bh + pad * 2;
    const g = c.getContext('2d')!;
    // moldura
    const th = this.themeSnapshot;
    const fg = g.createLinearGradient(0, 0, c.width, c.height);
    fg.addColorStop(0, th.frameColor1);
    fg.addColorStop(1, th.frameColor2);
    g.fillStyle = fg;
    rr(g, 0, 0, c.width, c.height, 34);
    g.fill();
    g.fillStyle = mix(th.boardColor1, '#000000', 0.35);
    rr(g, 6, 6, c.width - 12, c.height - 12, 30);
    g.fill();
    // tabuleiro xadrez
    g.save();
    rr(g, pad, pad, bw, bh, 18);
    g.clip();
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        g.fillStyle = (x + y) % 2 === 0 ? th.boardColor1 : th.boardColor2;
        g.fillRect(pad + x * this.cell, pad + y * this.cell, this.cell, this.cell);
      }
    }
    g.restore();
    this.boardLayer = c;
  }

  /* ---------------------------------------------------------------- */
  /* Cabeçalho                                                           */
  /* ---------------------------------------------------------------- */

  private drawHeader(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 58px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = rgba(e.settings.theme.frameColor1, 0.8);
    ctx.shadowBlur = 18;
    ctx.fillText(e.settings.theme.title || ' ', W / 2, 64);
    ctx.shadowBlur = 0;
    ctx.font = `600 27px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText('A cobra joga sozinha — os presentes mudam o jogo!', W / 2, 112);

    const cards: [string, string, string][] = [
      ['PONTOS', String(e.score), '#ffd166'],
      ['TAMANHO', String(e.size), '#7dffb2'],
      ['RECORDE', String(e.record), '#ff8fab'],
      ['TEMPO', fmtTime(e.roundTime), '#4fe3ff'],
    ];
    const cw = 235;
    const gap = 20;
    cards.forEach(([label, value, color], i) => {
      const x = 40 + i * (cw + gap);
      const y = 142;
      ctx.fillStyle = 'rgba(10,6,38,0.72)';
      rr(ctx, x, y, cw, 118, 24);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = `700 22px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText(label, x + cw / 2, y + 30);
      ctx.font = `800 58px ${FONT}`;
      ctx.fillStyle = color;
      ctx.fillText(value, x + cw / 2, y + 79);
    });
  }

  private drawStatusRow(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    const y = 280;
    ctx.textBaseline = 'middle';
    ctx.font = `700 26px ${FONT}`;
    ctx.textAlign = 'left';
    let hearts = '';
    for (let i = 0; i < MAX_LIVES; i++) hearts += i < e.lives ? '❤️' : '🖤';
    ctx.fillStyle = '#fff';
    ctx.fillText(hearts, 48, y);

    ctx.textAlign = 'center';
    const mid: string[] = [];
    if (e.shieldLeft > 0) mid.push(`🛡️ ${Math.ceil(e.shieldLeft / 1000)}s`);
    if (e.speedLeft > 0) mid.push(`⚡ ${Math.ceil(e.speedLeft / 1000)}s`);
    if (mid.length) {
      ctx.fillStyle = '#4fe3ff';
      ctx.fillText(mid.join('   '), W / 2, y);
    } else if (e.settings.autopilot !== 'off') {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = `600 24px ${FONT}`;
      ctx.fillText(e.settings.autopilot === 'full' ? '🤖 piloto automático' : '🤖 anti-batida', W / 2, y);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`⭐ dourada em ${e.likesToGolden} likes`, W - 48, y);
  }

  /* ---------------------------------------------------------------- */
  /* Tabuleiro                                                           */
  /* ---------------------------------------------------------------- */

  private drawBoard(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    const pad = 18;
    if (this.boardLayer) ctx.drawImage(this.boardLayer, this.bx - pad, this.by - pad);

    const cell = this.cell;
    const t = s.now / 1000;

    // maçãs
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
  }

  private drawApple(ctx: CanvasRenderingContext2D, cx: number, cy: number, cell: number, t: number, color: string): void {
    const pulse = 1 + Math.sin(t * 5 + cx) * 0.05;
    const r = cell * 0.36 * pulse;
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, mix(color, '#ffffff', 0.5));
    g.addColorStop(1, color);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.08, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4cd964';
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.35, cy - r * 0.85, r * 0.35, r * 0.18, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#7a4a2a';
    ctx.lineWidth = Math.max(2, cell * 0.04);
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.7);
    ctx.lineTo(cx + r * 0.05, cy - r * 1.05);
    ctx.stroke();
  }

  private drawGolden(ctx: CanvasRenderingContext2D, cx: number, cy: number, cell: number, t: number): void {
    const pulse = 1 + Math.sin(t * 6) * 0.1;
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.8 * pulse);
    halo.addColorStop(0, 'rgba(255,214,64,0.55)');
    halo.addColorStop(1, 'rgba(255,214,64,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, cell * 0.8 * pulse, 0, Math.PI * 2);
    ctx.fill();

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

  private drawSnake(ctx: CanvasRenderingContext2D, s: GameSession): void {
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
      ctx.save();
      const grad = ctx.createLinearGradient(head.x, head.y, tail.x + 0.01, tail.y + 0.01);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.shadowColor = c1;
      ctx.shadowBlur = 26;
      ctx.strokeStyle = grad;
      ctx.lineWidth = cell * 0.34;
      this.strokePath(ctx, pts);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = cell * 0.1;
      this.strokePath(ctx, pts);
      ctx.restore();
    } else {
      const grad = ctx.createLinearGradient(head.x, head.y, tail.x + 0.01, tail.y + 0.01);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      // sombra do corpo
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = cell * 0.8;
      this.strokePath(ctx, pts, 0, 4);
      // corpo
      ctx.strokeStyle = grad;
      ctx.lineWidth = cell * 0.76;
      this.strokePath(ctx, pts);
      // brilho
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = cell * 0.24;
      this.strokePath(ctx, pts, -cell * 0.14, -cell * 0.14);
    }

    // escudo
    if (e.shieldLeft > 0 && !dead) {
      const pulse = 0.5 + Math.sin(s.now / 160) * 0.5;
      ctx.strokeStyle = `rgba(79,227,255,${0.55 + pulse * 0.35})`;
      ctx.lineWidth = Math.max(3, cell * 0.08);
      ctx.beginPath();
      ctx.arc(head.x, head.y, cell * (0.62 + pulse * 0.06), 0, Math.PI * 2);
      ctx.stroke();
    }

    // cabeça + olhos
    const hr = cell * 0.46;
    ctx.fillStyle = dead ? '#9a9ab8' : e.speedLeft > 0 ? '#ffd23f' : mix(th.snakeColor, '#ffffff', 0.35);
    ctx.beginPath();
    ctx.arc(head.x, head.y, hr, 0, Math.PI * 2);
    ctx.fill();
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

  private strokePath(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], ox = 0, oy = 0): void {
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x + ox, p.y + oy) : ctx.lineTo(p.x + ox, p.y + oy)));
    if (pts.length === 1) ctx.lineTo(pts[0]!.x + ox + 0.01, pts[0]!.y + oy);
    ctx.stroke();
  }

  private drawReady(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    const w = this.cell * e.cols;
    const h = this.cell * e.rows;
    ctx.fillStyle = 'rgba(8,4,28,0.5)';
    rr(ctx, this.bx, this.by, w, h, 18);
    ctx.fill();
    const cx = this.bx + w / 2;
    const cy = this.by + h / 2;
    const secs = Math.ceil(e.readyLeft / 1000);
    const frac = (e.readyLeft % 1000) / 1000; // 1 -> 0 dentro de cada segundo
    const scale = 0.85 + (1 - frac) * 0.3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 64px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('PREPARE-SE!', cx, cy - 190);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.font = `900 260px ${FONT}`;
    ctx.fillStyle = '#ffd166';
    ctx.shadowColor = 'rgba(255,209,102,0.7)';
    ctx.shadowBlur = 30;
    ctx.fillText(String(secs), 0, 0);
    ctx.restore();
    ctx.font = `700 36px ${FONT}`;
    ctx.fillStyle = '#9be7ff';
    ctx.fillText('Comente a direção para guiar a cobra!', cx, cy + 190);
  }

  private images = new Map<string, HTMLImageElement>();
  /** Carrega (uma vez) e devolve a imagem se já estiver pronta. */
  private image(src: string): HTMLImageElement | null {
    let img = this.images.get(src);
    if (!img) {
      img = new Image();
      img.src = src;
      this.images.set(src, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  private drawBombs(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const cell = this.cell;
    const t = s.now / 1000;
    for (const b of s.engine.bombs) {
      const cx = this.bx + (b.x + 0.5) * cell;
      const cy = this.by + (b.y + 0.5) * cell + 2;
      const r = cell * 0.36;
      const dying = b.life < 3000;
      const blink = dying && Math.floor(t * 8) % 2 === 0;
      ctx.save();
      ctx.shadowColor = 'rgba(255,61,113,0.8)';
      ctx.shadowBlur = 14;
      const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
      g.addColorStop(0, blink ? '#ff8fab' : '#6b6b85');
      g.addColorStop(1, blink ? '#ff3d71' : '#14141f');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      // pavio
      ctx.strokeStyle = '#d9b27a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.3, cy - r * 0.8);
      ctx.quadraticCurveTo(cx + r * 0.7, cy - r * 1.3, cx + r * 0.5, cy - r * 1.5);
      ctx.stroke();
      ctx.fillStyle = Math.floor(t * 10) % 2 === 0 ? '#ffd166' : '#ff7a3d';
      ctx.beginPath();
      ctx.arc(cx + r * 0.5, cy - r * 1.5, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawEnded(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    const cell = this.cell;
    const w = cell * e.cols;
    const h = cell * e.rows;
    const g = ctx.createLinearGradient(0, this.by, 0, this.by + h);
    g.addColorStop(0, 'rgba(40,10,90,0.94)');
    g.addColorStop(1, 'rgba(5,5,30,0.96)');
    ctx.fillStyle = g;
    rr(ctx, this.bx, this.by, w, h, 18);
    ctx.fill();
    const cx = this.bx + w / 2;
    const cy = this.by + h / 2;
    const img = this.image('/gifts/galaxy.png');
    const bob = Math.sin(s.now / 400) * 10;
    if (img) ctx.drawImage(img, cx - 130, cy - 380 + bob, 260, 260);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 96px ${FONT}`;
    ctx.fillStyle = '#e8d9ff';
    ctx.shadowColor = 'rgba(124,77,255,0.9)';
    ctx.shadowBlur = 28;
    ctx.fillText('🌌 LIVE ENCERRADA', cx, cy - 60);
    ctx.shadowBlur = 0;
    ctx.font = `700 46px ${FONT}`;
    ctx.fillStyle = '#9be7ff';
    ctx.fillText(`Galáxia enviada por ${e.endedBy ?? '???'}`, cx, cy + 30);
    ctx.font = `800 60px ${FONT}`;
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`${e.score} pontos • recorde ${e.record}`, cx, cy + 120);
    ctx.font = `600 36px ${FONT}`;
    ctx.fillStyle = 'rgba(232,230,255,0.8)';
    ctx.fillText('Obrigado por assistir!', cx, cy + 200);
  }

  private drawGameOver(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    const cell = this.cell;
    const w = cell * e.cols;
    const h = cell * e.rows;
    ctx.fillStyle = 'rgba(8,4,28,0.72)';
    rr(ctx, this.bx, this.by, w, h, 18);
    ctx.fill();

    const cx = this.bx + w / 2;
    const cy = this.by + h / 2;
    const pop = easeOutBack(Math.min(1, (5000 - e.gameOverLeft) / 350));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(Math.max(0.01, pop), Math.max(0.01, pop));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${e.won ? 92 : 110}px ${FONT}`;
    ctx.fillStyle = e.won ? '#ffd166' : '#ff4f6d';
    ctx.shadowColor = e.won ? 'rgba(255,209,102,0.9)' : 'rgba(255,79,109,0.8)';
    ctx.shadowBlur = 24;
    ctx.fillText(e.won ? '🏆 ZEROU O JOGO!' : 'GAME OVER', 0, -150);
    ctx.shadowBlur = 0;
    ctx.font = `800 70px ${FONT}`;
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`${e.lastScore} pontos`, 0, -40);
    ctx.font = `700 40px ${FONT}`;
    ctx.fillStyle = '#e8e6ff';
    ctx.fillText(e.won ? 'Tabuleiro 100% preenchido!' : `Tamanho final: ${Math.max(e.size, 3)}`, 0, 28);
    if (e.lastWasRecord && e.lastScore > 0) {
      const p = 1 + Math.sin(s.now / 140) * 0.06;
      ctx.save();
      ctx.scale(p, p);
      ctx.fillStyle = '#7dffb2';
      ctx.font = `800 48px ${FONT}`;
      ctx.fillText('🏆 NOVO RECORDE!', 0, 100);
      ctx.restore();
    }
    ctx.font = `700 40px ${FONT}`;
    ctx.fillStyle = '#9be7ff';
    ctx.fillText(`Reiniciando em ${Math.max(1, Math.ceil(e.gameOverLeft / 1000))}…`, 0, 190);
    ctx.restore();
  }

  /* ---------------------------------------------------------------- */
  /* Votação                                                             */
  /* ---------------------------------------------------------------- */

  /** Faixa com os presentes e o que cada um faz (ex.: Rosa = 1 maçã, Perfume = 5 bombas). */
  private drawVotes(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const top = VOTE_Y - 20;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 30px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.shadowColor = rgba(s.engine.settings.theme.frameColor1, 0.8);
    ctx.shadowBlur = 14;
    ctx.fillText('🎁 MANDE UM PRESENTE E VEJA O QUE ACONTECE', W / 2, top + 6);
    ctx.shadowBlur = 0;

    const n = GIFTS.length;
    const gap = 10;
    const cw = Math.floor((1000 - gap * (n - 1)) / n);
    const y = top + 28;
    const h = 134;
    GIFTS.forEach((g, i) => {
      const x = 40 + i * (cw + gap);
      const flash = s.giftFlash && s.giftFlash.id === g.id ? Math.max(0, 1 - (s.now - s.giftFlash.at) / 1500) : 0;
      const color = g.effect.kind === 'bombs' ? '#ff5d8a' : g.effect.kind === 'apples' ? '#7dffb2' : '#b693ff';
      ctx.save();
      ctx.fillStyle = flash > 0 ? rgba(color, 0.35) : 'rgba(10,6,38,0.8)';
      rr(ctx, x, y, cw, h, 20);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = flash > 0 ? 6 : 3;
      ctx.globalAlpha = flash > 0 ? 1 : 0.65;
      rr(ctx, x, y, cw, h, 20);
      ctx.stroke();
      ctx.globalAlpha = 1;
      const img = this.image(g.image);
      if (img) ctx.drawImage(img, x + (cw - 58) / 2, y + 4, 58, 58);
      ctx.textAlign = 'center';
      ctx.font = `700 17px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(fit(ctx, g.label, cw - 8), x + cw / 2, y + 70);
      ctx.fillStyle = color;
      ctx.font = `900 30px ${FONT}`;
      const e = g.effect;
      const text = e.kind === 'apples' ? `${e.amount}🍎` : e.kind === 'bombs' ? `${e.amount}💣` : '🌌 FIM';
      ctx.fillText(text, x + cw / 2, y + 96);
      ctx.font = `600 15px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText(e.kind === 'apples' ? 'maçãs' : e.kind === 'bombs' ? 'bombas' : 'encerra a live', x + cw / 2, y + 120);
      ctx.restore();
    });
  }

  /* ---------------------------------------------------------------- */
  /* Ranking + feed                                                      */
  /* ---------------------------------------------------------------- */

  private drawPanels(ctx: CanvasRenderingContext2D, s: GameSession): void {
    const e = s.engine;
    const y = PANEL_Y;
    const h = 326;
    const rowH = 48;
    const panels = [
      { x: 40, w: 490, title: '🏆 TOP 5 AJUDANTES', color: '#ffd166' },
      { x: 550, w: 490, title: '📣 ÚLTIMOS EVENTOS', color: '#4fe3ff' },
    ];
    for (const p of panels) {
      ctx.fillStyle = 'rgba(10,6,38,0.78)';
      rr(ctx, p.x, y, p.w, h, 26);
      ctx.fill();
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 27px ${FONT}`;
      ctx.fillStyle = p.color;
      ctx.fillText(p.title, p.x + 24, y + 34);
    }

    // ranking
    const board = e.leaderboard(5);
    const medals = ['🥇', '🥈', '🥉', '4º', '5º'];
    ctx.font = `700 28px ${FONT}`;
    if (board.length === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = `600 26px ${FONT}`;
      ctx.fillText('Mande um presente', 64, y + 130);
      ctx.fillText('para aparecer aqui!', 64, y + 168);
    }
    board.forEach((b, i) => {
      const ry = y + 82 + i * rowH + rowH / 2;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.font = `700 28px ${FONT}`;
      ctx.fillText(medals[i]!, 64, ry);
      ctx.fillText(fit(ctx, b.user, 270), 126, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffd166';
      ctx.fillText(`${b.points}`, 40 + 490 - 24, ry);
    });

    // feed
    const items = s.feed.slice(-5);
    items.forEach((f, i) => {
      const age = s.now - f.at;
      const fadeIn = Math.min(1, age / 250);
      const ry = y + 82 + i * rowH + rowH / 2;
      ctx.save();
      ctx.globalAlpha = fadeIn * (i === items.length - 1 ? 1 : 0.55 + 0.45 * ((i + 1) / items.length));
      ctx.translate((1 - fadeIn) * 30, 0);
      ctx.textAlign = 'left';
      ctx.font = `600 26px ${FONT}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(f.icon, 574, ry);
      ctx.font = `800 26px ${FONT}`;
      ctx.fillStyle = f.color;
      const nameFit = fit(ctx, f.user, 170);
      ctx.fillText(nameFit, 616, ry);
      const nameW = ctx.measureText(nameFit).width;
      ctx.font = `500 24px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(fit(ctx, f.text, 490 - 24 - 66 - nameW - 12), 616 + nameW + 10, ry);
      ctx.restore();
    });
    if (items.length === 0) {
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = `600 26px ${FONT}`;
      ctx.fillText('Nada por aqui ainda…', 574, y + 130);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Partículas, alertas, avisos                                        */
  /* ---------------------------------------------------------------- */

  private drawParticles(ctx: CanvasRenderingContext2D, s: GameSession): void {
    for (const p of s.particles) {
      const k = 1 - p.life / p.max;
      ctx.globalAlpha = Math.max(0, k);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + k * 0.6), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Alerta num lugar FIXO da tela: só aparece/some com fade, sem deslizar nem tremer. */
  private drawAlert(ctx: CanvasRenderingContext2D, alert: AlertItem | null, now: number): void {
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
    const x = 60;
    const w = 960;
    const y = 336;
    const h = 176;

    ctx.save();
    ctx.globalAlpha = alpha;
    // cartão
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 30;
    ctx.fillStyle = 'rgba(12,7,40,0.94)';
    rr(ctx, x, y, w, h, 36);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    const border = ctx.createLinearGradient(x, y, x + w, y);
    border.addColorStop(0, c1);
    border.addColorStop(1, c2);
    ctx.strokeStyle = border;
    ctx.lineWidth = 5;
    rr(ctx, x, y, w, h, 36);
    ctx.stroke();

    // medalhão com a foto do presente
    const cx = x + 100;
    const cy = y + h / 2 - 4;
    const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 92);
    halo.addColorStop(0, rgba(c1, 0.55));
    halo.addColorStop(1, rgba(c1, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 92, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.arc(cx, cy, 66, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 3;
    ctx.stroke();
    const img = alert.image ? this.image(alert.image) : null;
    if (img) ctx.drawImage(img, cx - 54, cy - 54, 108, 108);
    else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 72px ${FONT}`;
      ctx.fillStyle = '#fff';
      ctx.fillText(alert.emoji, cx, cy + 4);
    }

    // textos
    const tx = x + 200;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `900 40px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(fit(ctx, alert.title, w - 230), tx, y + 56);
    // selo com o efeito
    ctx.font = `800 32px ${FONT}`;
    const label = fit(ctx, alert.subtitle, w - 270);
    const tw = ctx.measureText(label).width + 40;
    const pill = ctx.createLinearGradient(tx, 0, tx + tw, 0);
    pill.addColorStop(0, c1);
    pill.addColorStop(1, c2);
    ctx.fillStyle = pill;
    rr(ctx, tx, y + 88, tw, 50, 25);
    ctx.fill();
    ctx.fillStyle = '#10082e';
    ctx.fillText(label, tx + 20, y + 114);

    // tempo restante (barra fina na base)
    const frac = Math.max(0, Math.min(1, 1 - age / alert.duration));
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    rr(ctx, x + 36, y + h - 18, w - 72, 6, 3);
    ctx.fill();
    ctx.fillStyle = border;
    rr(ctx, x + 36, y + h - 18, Math.max(6, (w - 72) * frac), 6, 3);
    ctx.fill();
    ctx.restore();
  }

  private drawWarning(ctx: CanvasRenderingContext2D, text: string): void {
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

export { LIKES_PER_GOLDEN };
