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
  /** Linha de base das barras (fim da área visível). */
  base = H;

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
    // equalizador: barras que sobem com o som
    const barW = 26;
    const gap = (W - BANDS * barW) / (BANDS - 1);
    const grad = ctx.createLinearGradient(0, this.base, 0, this.base - 580);
    grad.addColorStop(0, th.snakeColor);
    grad.addColorStop(1, th.frameColor1);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.45;
    for (let i = 0; i < BANDS; i++) {
      const v = a.bands[i]!;
      const h = 8 + v * 560;
      ctx.fillRect(i * (barW + gap), this.base - h, barW, h);
    }
    ctx.globalAlpha = 1;
  }

  /** Tabuleiro vivo: moldura que pulsa com o grave, reflexo que passa de tempos em tempos e poeirinha. */
  drawBoardFx(_ctx: Ctx, _bx: number, _by: number, _bw: number, _bh: number, _nowMs: number, _th: Theme, _a: AudioLevels): void {
    // sem efeitos extras no tabuleiro: visual limpo
  }
}
