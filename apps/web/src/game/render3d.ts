import { mix, rgba } from './colors';
import type { OverlayRenderer } from './renderer';
import type { GameSession } from './session';

type Ctx = CanvasRenderingContext2D;
interface Vp {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface P {
  x: number;
  y: number;
  d: number;
  s: number; // pixels por unidade do mundo nessa profundidade
}
interface Drawable {
  d: number;
  draw: () => void;
}
interface Dust {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
}

const YAW = 0.5; // ~29°: câmera na diagonal
const PITCH = 0.82; // ~47° de inclinação
const DIST = 15;

/**
 * Cena pseudo-3D no canvas 2D: câmera em perspectiva, na diagonal, seguindo a cabeça da cobra.
 * Chão, paredes, cobra de esferas com sombra, maçãs, bombas, poeira e linhas de velocidade (estilo jogo de rally).
 */
export class Scene3D {
  private camX = 0;
  private camY = 0;
  private inited = false;
  private lastNow = 0;
  private roll = 0;
  private shake = 0;
  private lastLen = 0;
  private dust: Dust[] = [];
  private lastDust = 0;
  private cx = 0;
  private cy = 0;
  private F = 1000;
  private cosY = Math.cos(YAW);
  private sinY = Math.sin(YAW);
  private cosP = Math.cos(PITCH);
  private sinP = Math.sin(PITCH);

  project(wx: number, wy: number, wz: number): P | null {
    const rx = wx - this.camX;
    const ry = wy - this.camY;
    const xp = rx * this.cosY - ry * this.sinY;
    const yp = rx * this.sinY + ry * this.cosY;
    const d = DIST - yp * this.cosP - wz * this.sinP;
    if (d < 1.5) return null;
    return { x: this.cx + (this.F * xp) / d, y: this.cy - (this.F * (wz * this.cosP - yp * this.sinP)) / d, d, s: this.F / d };
  }

  cellCenter = (x: number, y: number): { x: number; y: number } => {
    const p = this.project(x + 0.5, y + 0.5, 0.3);
    return p ? { x: p.x, y: p.y } : { x: this.cx, y: this.cy };
  };

  draw(r: OverlayRenderer, ctx: Ctx, s: GameSession, vp: Vp, radius: number): void {
    const e = s.engine;
    const th = e.settings.theme;
    const t = s.now / 1000;
    const dt = this.lastNow ? Math.min(0.1, (s.now - this.lastNow) / 1000) : 0.016;
    this.lastNow = s.now;

    // ---- posição da cabeça (interpolada) e câmera que a segue ----
    const a = e.phase === 'playing' ? e.alpha : 1;
    const cur = e.snake[0]!;
    const prv = e.prevSnake[0] ?? cur;
    const hx = prv.x + (cur.x - prv.x) * a + 0.5;
    const hy = prv.y + (cur.y - prv.y) * a + 0.5;
    if (!this.inited || Math.hypot(hx - this.camX, hy - this.camY) > 8) {
      this.camX = hx;
      this.camY = hy;
      this.inited = true;
    }
    const k = 1 - Math.exp(-dt * 3.2);
    this.camX += (hx - this.camX) * k;
    this.camY += (hy - this.camY) * k;

    // balanço da câmera: sacode ao comer, inclina um pouco nas curvas
    if (e.snake.length > this.lastLen && this.lastLen > 0) this.shake = 1;
    this.lastLen = e.snake.length;
    this.shake *= Math.exp(-dt * 6);
    const turbo = e.speedLeft > 0 ? 0.35 : 0;
    const sh = Math.max(this.shake, turbo);
    const rollT = e.dir === 'right' ? 0.03 : e.dir === 'left' ? -0.03 : 0;
    this.roll += (rollT - this.roll) * (1 - Math.exp(-dt * 3));

    this.cx = vp.x + vp.w / 2;
    this.cy = vp.y + vp.h * 0.66;
    this.F = vp.w * 1.0;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect?.(vp.x, vp.y, vp.w, vp.h, Math.max(8, radius));
    if (!ctx.roundRect) ctx.rect(vp.x, vp.y, vp.w, vp.h);
    ctx.clip();
    ctx.translate(vp.x + vp.w / 2 + Math.sin(t * 60) * 5 * sh, vp.y + vp.h / 2 + Math.cos(t * 53) * 5 * sh);
    ctx.rotate(this.roll);
    ctx.translate(-(vp.x + vp.w / 2), -(vp.y + vp.h / 2));

    this.sky(ctx, vp, th);
    this.ground(ctx, vp, e.cols, e.rows, th);
    const walls = this.wallsList(e.cols, e.rows, th);
    for (const w of walls) if (w.far) w.draw(ctx, 1);
    this.shadows(r, ctx, s);

    // ---- itens e cobra, do mais longe para o mais perto ----
    const list: Drawable[] = [];
    for (const ap of e.apples) {
      const p = this.project(ap.x + 0.5, ap.y + 0.5, 0.35);
      if (!p) continue;
      list.push({
        d: p.d,
        draw: () => {
          const bob = Math.sin(t * 3 + ap.x) * 0.06 * p.s;
          if (ap.kind === 'golden') r.drawGolden(ctx, p.x, p.y - bob, p.s, t);
          else r.drawApple(ctx, p.x, p.y - bob, p.s, t, th.appleColor);
        },
      });
    }
    for (const b of e.bombs) {
      const p = this.project(b.x + 0.5, b.y + 0.5, 0.3);
      if (!p) continue;
      list.push({ d: p.d, draw: () => r.drawBombAt(ctx, b, p.x, p.y, p.s, t) });
    }
    this.snake(r, ctx, s, list, hx, hy);
    this.dustList(ctx, s, list, dt, hx, hy);
    list.sort((p, q) => q.d - p.d);
    for (const it of list) it.draw();

    for (const w of walls) if (!w.far) w.draw(ctx, 0.5);

    // ---- linhas de velocidade (turbo) e vinheta ----
    if (e.speedLeft > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 3;
      for (let i = 0; i < 18; i++) {
        const ang = (i / 18) * Math.PI * 2 + 0.3;
        const f = (t * 2.2 + i * 0.37) % 1;
        const r0 = (0.35 + f * 0.5) * vp.w;
        const r1 = r0 + 60 + f * 90;
        ctx.globalAlpha = 0.5 * (1 - f);
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(ang) * r0, this.cy - vp.h * 0.2 + Math.sin(ang) * r0 * 0.9);
        ctx.lineTo(this.cx + Math.cos(ang) * r1, this.cy - vp.h * 0.2 + Math.sin(ang) * r1 * 0.9);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const vg = ctx.createRadialGradient(this.cx, vp.y + vp.h * 0.5, vp.h * 0.3, this.cx, vp.y + vp.h * 0.5, vp.h * 0.85);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(vp.x - 20, vp.y - 20, vp.w + 40, vp.h + 40);
    ctx.restore();
  }

  /** Céu em degradê + duas camadas de montanhas distantes que se movem (paralaxe) com a câmera. */
  private sky(ctx: Ctx, vp: Vp, th: { bgColor1: string; bgColor2: string; frameColor1: string; frameColor2: string }): void {
    const g = ctx.createLinearGradient(0, vp.y, 0, vp.y + vp.h);
    g.addColorStop(0, mix(th.bgColor1, '#000000', 0.45));
    g.addColorStop(0.45, mix(th.bgColor1, th.frameColor1, 0.25));
    g.addColorStop(1, mix(th.bgColor2, '#000000', 0.5));
    ctx.fillStyle = g;
    ctx.fillRect(vp.x - 40, vp.y - 40, vp.w + 80, vp.h + 80);
    const base = vp.y + vp.h * 0.2;
    for (let layer = 0; layer < 2; layer++) {
      const par = layer === 0 ? 14 : 30;
      const off = -((this.camX * par + this.camY * par * 0.5) % 400);
      ctx.fillStyle = layer === 0 ? mix(th.bgColor1, th.frameColor2, 0.22) : mix(th.bgColor1, '#000000', 0.25);
      ctx.beginPath();
      ctx.moveTo(vp.x - 450, base + 120);
      for (let i = -1; i < 7; i++) {
        const px = vp.x + off + i * 200;
        const h = 60 + ((i * 7919 + layer * 31) % 100) + layer * 20;
        ctx.lineTo(px, base + 100 - h * (layer ? 0.7 : 0.5));
        ctx.lineTo(px + 100, base + 100 - h * (layer ? 0.25 : 0.2));
      }
      ctx.lineTo(vp.x + vp.w + 500, base + 120);
      ctx.closePath();
      ctx.fill();
    }
  }

  private ground(ctx: Ctx, vp: Vp, cols: number, rows: number, th: { boardColor1: string; boardColor2: string; bgColor1: string }): void {
    const fog = mix(th.bgColor1, '#000000', 0.3);
    // só desenha a vizinhança da câmera (o resto está fora da tela)
    const x0 = Math.max(0, Math.floor(this.camX - 11));
    const x1 = Math.min(cols, Math.ceil(this.camX + 11));
    const y0 = Math.max(0, Math.floor(this.camY - 11));
    const y1 = Math.min(rows, Math.ceil(this.camY + 11));
    const minX = vp.x - 80;
    const maxX = vp.x + vp.w + 80;
    const minY = vp.y - 80;
    const maxY = vp.y + vp.h + 80;
    ctx.lineWidth = 1;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const a = this.project(x, y, 0);
        const b = this.project(x + 1, y, 0);
        const c = this.project(x + 1, y + 1, 0);
        const d = this.project(x, y + 1, 0);
        if (!a || !b || !c || !d) continue;
        if ((a.x < minX && b.x < minX && c.x < minX && d.x < minX) || (a.x > maxX && b.x > maxX && c.x > maxX && d.x > maxX)) continue;
        if ((a.y < minY && b.y < minY && c.y < minY && d.y < minY) || (a.y > maxY && b.y > maxY && c.y > maxY && d.y > maxY)) continue;
        const depth = (a.d + c.d) / 2;
        const f = Math.min(0.75, Math.max(0, (depth - 13) / 16));
        const base = (x + y) % 2 === 0 ? th.boardColor1 : th.boardColor2;
        const col = mix(base, fog, f);
        ctx.fillStyle = col;
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  private wallsList(cols: number, rows: number, th: { frameColor1: string; frameColor2: string }): { far: boolean; d: number; draw: (ctx: Ctx, alpha: number) => void }[] {
    const H = 0.32;
    const quads: { pts: [number, number, number][]; c: string; top?: boolean }[] = [
      { pts: [[0, 0, 0], [cols, 0, 0], [cols, 0, H], [0, 0, H]], c: th.frameColor1 },
      { pts: [[cols, 0, 0], [cols, rows, 0], [cols, rows, H], [cols, 0, H]], c: th.frameColor2 },
      { pts: [[0, rows, 0], [cols, rows, 0], [cols, rows, H], [0, rows, H]], c: th.frameColor2 },
      { pts: [[0, 0, 0], [0, rows, 0], [0, rows, H], [0, 0, H]], c: th.frameColor1 },
    ];
    const out: { far: boolean; d: number; draw: (ctx: Ctx, alpha: number) => void }[] = [];
    for (const q of quads) {
      const pr = q.pts.map(([x, y, z]) => this.project(x, y, z));
      if (pr.some((p) => !p)) continue;
      const ps = pr as P[];
      // só as faces voltadas para a câmera (área assinada)
      let area = 0;
      for (let i = 0; i < 4; i++) {
        const p = ps[i]!;
        const n = ps[(i + 1) % 4]!;
        area += p.x * n.y - n.x * p.y;
      }
      const d = ps.reduce((acc, p) => acc + p.d, 0) / 4;
      const far = d > DIST;
      out.push({
        far,
        d,
        draw: (ctx, alpha) => {
          if (Math.abs(area) < 1) return;
          ctx.globalAlpha = alpha;
          const g = ctx.createLinearGradient(0, ps[0]!.y, 0, ps[3]!.y);
          g.addColorStop(0, mix(q.c, '#ffffff', 0.15));
          g.addColorStop(1, mix(q.c, '#000000', 0.6));
          ctx.fillStyle = g;
          ctx.beginPath();
          ps.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = rgba('#ffffff', 0.35);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ps[3]!.x, ps[3]!.y);
          ctx.lineTo(ps[2]!.x, ps[2]!.y);
          ctx.stroke();
          ctx.globalAlpha = 1;
        },
      });
    }
    return out;
  }

  /** Pontos do corpo (em unidades de célula) com 4 amostras por célula para ficar liso. */
  private bodySamples(s: GameSession): { x: number; y: number; i: number; n: number }[] {
    const e = s.engine;
    const a = e.phase === 'playing' ? e.alpha : 1;
    const pts = e.snake.map((p, i) => {
      const pv = e.prevSnake[i] ?? p;
      return { x: pv.x + (p.x - pv.x) * a + 0.5, y: pv.y + (p.y - pv.y) * a + 0.5 };
    });
    const out: { x: number; y: number; i: number; n: number }[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i]!;
      const q = pts[i + 1]!;
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      const n = Math.max(1, Math.round(len * 3));
      for (let k = 0; k < n; k++) out.push({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n, i: 0, n: 0 });
    }
    const last = pts[pts.length - 1]!;
    out.push({ x: last.x, y: last.y, i: 0, n: 0 });
    const N = out.length;
    out.forEach((o, i) => {
      o.i = i;
      o.n = N;
    });
    return out;
  }

  private radius(i: number, n: number): number {
    return 0.34 - 0.12 * Math.pow(n <= 1 ? 0 : i / (n - 1), 1.5);
  }

  private shadows(r: OverlayRenderer, ctx: Ctx, s: GameSession): void {
    const sh = r.softShadow(64);
    ctx.globalAlpha = 0.5;
    const smp = this.bodySamples(s);
    for (let i = 0; i < smp.length; i += 2) {
      const o = smp[i]!;
      const p = this.project(o.x + 0.12, o.y + 0.12, 0);
      if (!p) continue;
      const w = this.radius(i, o.n) * p.s * 2.6;
      ctx.drawImage(sh.canvas, p.x - w / 2, p.y - w * 0.28, w, w * 0.56);
    }
    for (const ap of s.engine.apples) {
      const p = this.project(ap.x + 0.5, ap.y + 0.5, 0);
      if (!p) continue;
      const w = p.s * 0.9;
      ctx.drawImage(sh.canvas, p.x - w / 2, p.y - w * 0.22, w, w * 0.44);
    }
    ctx.globalAlpha = 1;
  }

  private snake(r: OverlayRenderer, ctx: Ctx, s: GameSession, list: Drawable[], hx: number, hy: number): void {
    const e = s.engine;
    const th = e.settings.theme;
    const dead = e.phase === 'gameover';
    const [c1, c2] = dead ? ['#8a8aa8', '#55557a'] : e.speedLeft > 0 ? ['#ffe66d', '#ff9f1c'] : [th.snakeColor, th.snakeColor2];
    const STEPS = 10;
    const cols = Array.from({ length: STEPS }, (_, k) => r.safeHex(mix(c1, c2, k / (STEPS - 1))));
    const smp = this.bodySamples(s);
    const N = smp.length;
    for (let i = N - 1; i >= 1; i--) {
      const o = smp[i]!;
      const rad = this.radius(i, N);
      const p = this.project(o.x, o.y, rad * 0.9);
      if (!p) continue;
      const sp = r.sphere(cols[Math.min(STEPS - 1, Math.round((i / Math.max(1, N - 1)) * (STEPS - 1)))]!, 64);
      const dia = rad * 2.1 * p.s;
      list.push({ d: p.d, draw: () => ctx.drawImage(sp.canvas, p.x - dia / 2, p.y - dia / 2, dia, dia) });
    }
    // cabeça com olhos
    const hrad = 0.44;
    const hp = this.project(hx, hy, hrad * 0.95);
    if (hp) {
      const dir = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[e.dir];
      const px = -dir[1]!;
      const py = dir[0]!;
      list.push({
        d: hp.d - 0.06,
        draw: () => {
          const sp = r.sphere(r.safeHex(dead ? '#9a9ab8' : e.speedLeft > 0 ? '#ffd23f' : mix(th.snakeColor, '#ffffff', 0.15)), 64);
          const dia = hrad * 2.15 * hp.s;
          ctx.drawImage(sp.canvas, hp.x - dia / 2, hp.y - dia / 2, dia, dia);
          for (const side of [-1, 1]) {
            const ep = this.project(hx + dir[0]! * 0.28 + px * side * 0.24, hy + dir[1]! * 0.28 + py * side * 0.24, hrad * 1.25);
            if (!ep) continue;
            const er = 0.12 * ep.s;
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(ep.x, ep.y, er, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#16102e';
            ctx.beginPath();
            ctx.arc(ep.x + dir[0]! * er * 0.25, ep.y + dir[1]! * er * 0.15, er * 0.52, 0, Math.PI * 2);
            ctx.fill();
          }
        },
      });
    }
  }

  /** Poeira levantada atrás da cobra (efeito de rally). */
  private dustList(ctx: Ctx, s: GameSession, list: Drawable[], dt: number, hx: number, hy: number): void {
    const e = s.engine;
    if (e.phase === 'playing' && s.now - this.lastDust > 55) {
      this.lastDust = s.now;
      const dir = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[e.dir];
      const turbo = e.speedLeft > 0;
      for (let i = 0; i < (turbo ? 2 : 1); i++) {
        this.dust.push({
          x: hx - dir[0]! * 0.55 + (Math.random() - 0.5) * 0.4,
          y: hy - dir[1]! * 0.55 + (Math.random() - 0.5) * 0.4,
          z: 0.08,
          vx: -dir[0]! * 0.3 + (Math.random() - 0.5) * 0.5,
          vy: -dir[1]! * 0.3 + (Math.random() - 0.5) * 0.5,
          life: 0,
          max: 0.55 + Math.random() * 0.35,
        });
      }
      if (this.dust.length > 40) this.dust.splice(0, this.dust.length - 40);
    }
    for (const d of this.dust) {
      d.life += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += 0.5 * dt;
    }
    this.dust = this.dust.filter((d) => d.life < d.max);
    for (const d of this.dust) {
      const p = this.project(d.x, d.y, d.z);
      if (!p) continue;
      const f = d.life / d.max;
      list.push({
        d: p.d,
        draw: () => {
          ctx.globalAlpha = 0.22 * (1 - f);
          ctx.fillStyle = '#b9a88a';
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.s * (0.1 + f * 0.22), 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        },
      });
    }
  }
}
