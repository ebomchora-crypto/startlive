/** Animações de fundo/tabuleiro e visualizador de som. Tudo leve: sem shadowBlur, sprites em cache. */
type Ctx = CanvasRenderingContext2D;

export const BANDS = 32;

/** Nível de som atual (0–1), preenchido pelo overlay a cada quadro. */
export class AudioLevels {
  level = 0;
  bass = 0;
  bands = new Float32Array(BANDS);
}

interface Theme {
  snakeColor: string;
  snakeColor2: string;
  frameColor1: string;
  frameColor2: string;
}

const W = 1080;
const H = 1920;

// posições fixas (sem aleatório a cada quadro)
const STARS = Array.from({ length: 38 }, (_, i) => ({
  x: ((i * 7919) % 1000) / 1000,
  y: ((i * 104729) % 1000) / 1000,
  s: 1.5 + ((i * 31) % 3),
  p: (i * 1.7) % 6.28,
  v: 0.4 + ((i * 13) % 10) / 12,
}));
const DUST = Array.from({ length: 14 }, (_, i) => ({ x: ((i * 6151) % 1000) / 1000, p: i * 0.9, v: 0.03 + ((i * 17) % 10) / 400, r: 1.5 + (i % 3) }));

function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class AmbientFx {
  private blobs = new Map<string, HTMLCanvasElement>();
  /** Reduz detalhes em aparelhos fracos (resolução baixa). */
  lite = false;

  private blob(color: string): HTMLCanvasElement {
    let c = this.blobs.get(color);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
      this.blobs.set(color, c);
    }
    return c;
  }

  /** Fundo vivo: brilhos coloridos que flutuam, estrelinhas e as barras do som. */
  drawBackground(ctx: Ctx, nowMs: number, th: Theme, a: AudioLevels): void {
    const t = nowMs / 1000;
    const boost = 0.5 + a.level * 0.9 + a.bass * 0.6;
    const defs: [string, number, number, number, number][] = [
      [th.snakeColor, 0.1, 0.07, 0.25, 0.2],
      [th.frameColor1, 0.13, 0.09, 0.75, 0.55],
      [th.frameColor2, 0.08, 0.11, 0.35, 0.85],
    ];
    ctx.globalAlpha = Math.min(0.5, 0.2 * boost);
    defs.forEach(([color, sx, sy, bx, by], i) => {
      const cx = (bx + Math.sin(t * sx * 6 + i * 2) * 0.28) * W;
      const cy = (by + Math.cos(t * sy * 6 + i) * 0.2) * H;
      const r = 520 + Math.sin(t * 0.8 + i) * 60 + a.bass * 140;
      ctx.drawImage(this.blob(color), cx - r, cy - r, r * 2, r * 2);
    });

    // raios de luz girando devagar a partir do topo
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 7; i++) {
      const ang = Math.PI / 2 + Math.sin(t * 0.15 + i * 0.9) * 0.9;
      const spread = 0.05 + 0.02 * Math.sin(t * 0.5 + i);
      ctx.globalAlpha = 0.035 + a.level * 0.05;
      ctx.beginPath();
      ctx.moveTo(W / 2, -60);
      ctx.lineTo(W / 2 + Math.cos(ang - spread) * 2600, -60 + Math.sin(ang - spread) * 2600);
      ctx.lineTo(W / 2 + Math.cos(ang + spread) * 2600, -60 + Math.sin(ang + spread) * 2600);
      ctx.closePath();
      ctx.fill();
    }
    // bokeh: bolhas de luz subindo
    for (let i = 0; i < 9; i++) {
      const sp = 0.02 + (i % 4) * 0.008;
      const y = H + 200 - ((t * sp * H + i * 410) % (H + 400));
      const x = ((i * 389) % W) + Math.sin(t * 0.6 + i) * 60;
      const r = 60 + (i % 3) * 40;
      ctx.globalAlpha = 0.16 + 0.1 * Math.sin(t + i);
      ctx.drawImage(this.blob(i % 2 ? th.snakeColor2 : th.frameColor2), x - r, y - r, r * 2, r * 2);
    }

    if (!this.lite) {
      ctx.fillStyle = '#ffffff';
      for (const s of STARS) {
        const tw = Math.sin(t * s.v * 2 + s.p);
        ctx.globalAlpha = 0.12 + 0.4 * tw * tw;
        const y = (s.y * H + t * 14 * s.v) % H;
        ctx.fillRect(s.x * W, y, s.s, s.s);
      }
    }

    // equalizador: barras que sobem com o som
    const barW = 26;
    const gap = (W - BANDS * barW) / (BANDS - 1);
    const grad = ctx.createLinearGradient(0, H, 0, H - 580);
    grad.addColorStop(0, th.snakeColor);
    grad.addColorStop(1, th.frameColor1);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.45;
    for (let i = 0; i < BANDS; i++) {
      const v = a.bands[i]!;
      const h = 8 + v * 560;
      ctx.fillRect(i * (barW + gap), H - h, barW, h);
    }
    ctx.globalAlpha = 1;
  }

  /** Tabuleiro vivo: moldura que pulsa com o grave, reflexo que passa de tempos em tempos e poeirinha. */
  drawBoardFx(ctx: Ctx, bx: number, by: number, bw: number, bh: number, nowMs: number, th: Theme, a: AudioLevels): void {
    const t = nowMs / 1000;
    const pulse = a.bass;
    // moldura pulsando
    ctx.lineWidth = 4 + pulse * 14;
    const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    const shift = (Math.sin(t * 0.9) + 1) / 2;
    g.addColorStop(0, shift > 0.5 ? th.frameColor1 : th.frameColor2);
    g.addColorStop(1, shift > 0.5 ? th.frameColor2 : th.frameColor1);
    ctx.strokeStyle = g;
    ctx.globalAlpha = 0.18 + pulse * 0.55;
    rrect(ctx, bx - 26, by - 26, bw + 52, bh + 52, 40);
    ctx.stroke();

    // luzinhas correndo pela moldura (pulsam com o grave)
    const px = bx - 21;
    const py = by - 21;
    const pw = bw + 42;
    const ph = bh + 42;
    const per = 2 * (pw + ph);
    const N = 46;
    for (let i = 0; i < N; i++) {
      let d = (((i / N + t * 0.06) % 1) * per);
      let x: number;
      let y: number;
      if (d < pw) { x = px + d; y = py; }
      else if ((d -= pw) < ph) { x = px + pw; y = py + d; }
      else if ((d -= ph) < pw) { x = px + pw - d; y = py + ph; }
      else { d -= pw; x = px; y = py + ph - d; }
      const on = 0.35 + 0.65 * Math.pow((Math.sin(t * 3 - i * 0.55) + 1) / 2, 2);
      ctx.globalAlpha = Math.min(1, on * (0.55 + a.bass * 0.6));
      ctx.fillStyle = i % 2 ? th.frameColor1 : '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, 3 + on * 1.5 + a.bass * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    rrect(ctx, bx, by, bw, bh, 12);
    ctx.clip();
    // reflexo diagonal a cada ~7 s
    const phase = (t % 7) / 1.6;
    if (phase < 1) {
      const sx = bx - bh * 0.4 + phase * (bw + bh * 0.8);
      const sg = ctx.createLinearGradient(sx - 90, 0, sx + 90, 0);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(255,255,255,0.13)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(sx - 90, by);
      ctx.lineTo(sx + 90, by);
      ctx.lineTo(sx + 90 - bh * 0.4, by + bh);
      ctx.lineTo(sx - 90 - bh * 0.4, by + bh);
      ctx.closePath();
      ctx.fill();
    }
    // poeirinha flutuando
    if (!this.lite) {
      ctx.fillStyle = '#ffffff';
      for (const d of DUST) {
        const y = by + bh - ((t * d.v * bh + d.p * 90) % bh);
        const x = bx + d.x * bw + Math.sin(t + d.p) * 14;
        ctx.globalAlpha = 0.18 + 0.12 * Math.sin(t * 2 + d.p) + a.level * 0.2;
        ctx.beginPath();
        ctx.arc(x, y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}
