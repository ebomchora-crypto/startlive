import {
  DEFAULT_SETTINGS,
  DIRECTION_ARROW,
  DIRECTION_LABEL,
  GIFTS,
  MAX_LIVES,
  describeEffect,
  SnakeEngine,
  type Direction,
  type FxEvent,
  type GameSettings,
  type LiveEvent,
} from '@startlive/shared';
import type { Sfx } from './sfx';

export interface FeedItem {
  id: number;
  icon: string;
  user: string;
  text: string;
  color: string;
  at: number;
}

export type AlertKind = 'gift' | 'big' | 'follow' | 'golden' | 'effect' | 'save' | 'bomb' | 'end';

export interface AlertItem {
  id: number;
  kind: AlertKind;
  emoji: string;
  /** Arte do presente (caminho em /public) — se carregada, substitui o emoji. */
  image?: string;
  title: string;
  subtitle: string;
  duration: number;
  /** Preenchido quando o alerta começa a ser exibido. */
  startedAt: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

export const FEED_MAX = 6;
const ALERT_QUEUE_MAX = 6;
const PARTICLE_MAX = 260;

const ARROW_EMOJI: Record<Direction, string> = { up: '⬆️', down: '⬇️', left: '⬅️', right: '➡️' };

/** Une o motor do jogo com o estado de interface (feed, alertas, partículas) e os sons. */
export class GameSession {
  engine: SnakeEngine;
  feed: FeedItem[] = [];
  alerts: AlertItem[] = [];
  currentAlert: AlertItem | null = null;
  particles: Particle[] = [];
  /** Cresce a cada tremor de tela (game over / presente grande). */
  shake = 0;
  now = 0;
  /** Último presente recebido (a faixa de presentes pisca o card correspondente). */
  giftFlash: { id: string | null; at: number } | null = null;
  private nextId = 1;

  constructor(
    settings: GameSettings = DEFAULT_SETTINGS,
    private sfx?: Sfx,
  ) {
    this.engine = new SnakeEngine({ settings });
    this.sfx && (this.sfx.enabled = settings.sound);
  }

  applySettings(s: GameSettings): void {
    this.engine.applySettings(s);
    if (this.sfx) this.sfx.enabled = s.sound;
  }

  /** Recebe um evento classificado pelo worker. */
  handleEvent(ev: LiveEvent): void {
    const e = this.engine;
    switch (ev.type) {
      case 'comment': {
        if (!ev.command) return;
        if (e.vote(ev.user, ev.command)) {
          this.pushFeed('🗳️', ev.user, `votou ${ARROW_EMOJI[ev.command]} ${DIRECTION_LABEL[ev.command].toLowerCase()}`, '#9be7ff');
        }
        return;
      }
      case 'gift': {
        e.gift(ev.user, ev.effect, ev.count);
        this.giftFlash = { id: ev.giftId, at: this.now };
        const qty = ev.count > 1 ? ` x${ev.count}` : '';
        const image = GIFTS.find((g) => g.id === ev.giftId)?.image;
        const what = e.settings.giftEffects ? describeEffect(ev.effect, ev.count) : 'Obrigado pelo presente!';
        const kind: AlertKind = ev.effect.kind === 'end' ? 'end' : ev.effect.kind === 'bombs' ? 'bomb' : 'gift';
        const big = ev.effect.kind === 'end' || ev.effect.amount * ev.count >= 10;
        this.pushAlert({
          kind,
          emoji: ev.effect.kind === 'bombs' ? '💣' : ev.effect.kind === 'end' ? '🌌' : '🍎',
          image,
          title: `${ev.user} mandou ${ev.giftName}${qty}!`,
          subtitle: ev.effect.kind === 'end' && e.settings.giftEffects ? 'A LIVE ENCERRA!' : what.charAt(0).toUpperCase() + what.slice(1) + '!',
          duration: big ? 3200 : 2600,
        });
        this.sfx?.play(big ? 'bigGift' : ev.effect.kind === 'bombs' ? 'protected' : 'gift');
        if (big) this.shake = Math.max(this.shake, 14);
        this.pushFeed(ev.effect.kind === 'bombs' ? '💣' : ev.effect.kind === 'end' ? '🌌' : '🍎', ev.user, `enviou ${ev.giftName}${qty} (${what})`, '#ffd166');
        this.burst(this.canvasCenterX(), 330, big ? 60 : 24, ['#ff4fd8', '#ffd166', '#4fe3ff']);
        return;
      }
      case 'follow': {
        const gained = e.follow(ev.user);
        this.pushAlert({
          kind: 'follow',
          emoji: '👋',
          title: `Bem-vindo(a), ${ev.user}!`,
          subtitle: gained ? `Novo seguidor: +1 vida ❤️ (${e.lives}/${MAX_LIVES})` : `Novo seguidor! Vidas no máximo (${MAX_LIVES}/${MAX_LIVES})`,
          duration: 2800,
        });
        this.sfx?.play('follow');
        this.pushFeed('➕', ev.user, 'começou a seguir', '#7dffb2');
        this.burst(this.canvasCenterX(), 330, 26, ['#7dffb2', '#4fe3ff', '#ffffff']);
        return;
      }
      case 'like': {
        e.likes(ev.count);
        if (ev.count >= 20) this.pushFeed('❤️', ev.user, `mandou ${ev.count} likes`, '#ff8fab');
        return;
      }
      case 'share':
        this.pushFeed('🔁', ev.user, 'compartilhou a live', '#c9b6ff');
        return;
    }
  }

  /** Comando do painel: recomeça o jogo (ex.: depois da Galáxia). */
  reset(): void {
    this.engine.restart();
    this.alerts = [];
    this.currentAlert = null;
  }

  /** Avança o jogo e a interface. `dtMs` em milissegundos. */
  update(dtMs: number, nowMs: number): void {
    const dt = Math.min(dtMs, 250);
    this.now = nowMs;
    this.engine.advance(dt);
    for (const fx of this.engine.drainFx()) this.onFx(fx);
    this.updateAlerts(nowMs);
    this.updateParticles(dt);
    this.shake = Math.max(0, this.shake - dt * 0.03);
  }

  /* ---------------------------------------------------------------- */

  private onFx(fx: FxEvent): void {
    switch (fx.type) {
      case 'eat': {
        const { x, y } = this.cellCenter(fx.x, fx.y);
        this.burst(x, y, fx.golden ? 28 : 12, fx.golden ? ['#ffd23f', '#fff4b0', '#ff9f1c'] : ['#ff5d73', '#ff9aa8', '#7dffb2']);
        this.sfx?.play(fx.golden ? 'golden' : 'eat');
        return;
      }
      case 'gameover':
        this.sfx?.play(fx.won ? 'bigGift' : 'gameover');
        this.shake = 22;
        if (fx.won) {
          for (let i = 0; i < 5; i++) {
            this.burst(180 + i * 180, 700, 40, ['#ffd166', '#ff4fd8', '#4fe3ff', '#7dffb2']);
          }
        }
        return;
      case 'restart':
        this.sfx?.play('restart');
        return;
      case 'protected': {
        const { x, y } = this.cellCenter(fx.x, fx.y);
        this.burst(x, y, 30, fx.by === 'shield' ? ['#4fe3ff', '#ffffff'] : ['#ff5d73', '#ffb3c0']);
        this.pushAlert({
          kind: 'save',
          emoji: fx.by === 'shield' ? '🛡️' : '❤️',
          title: fx.by === 'shield' ? 'O escudo salvou a cobra!' : 'Uma vida extra foi usada!',
          subtitle: fx.by === 'shield' ? 'Bateu e sobreviveu' : `Vidas restantes: ${this.engine.lives}`,
          duration: 2200,
        });
        this.sfx?.play('protected');
        return;
      }
      case 'live-ended':
        this.sfx?.play('gameover');
        this.shake = 30;
        for (let i = 0; i < 6; i++) this.burst(120 + i * 170, 700, 40, ['#7c4dff', '#4fe3ff', '#ff4fd8', '#ffffff']);
        return;
      case 'golden-spawn':
        this.pushAlert({
          kind: 'golden',
          emoji: '⭐',
          title: 'Maçã dourada apareceu!',
          subtitle: 'Vale 5 pontos — 100 likes!',
          duration: 2400,
        });
        this.sfx?.play('golden');
        return;
      default:
        return;
    }
  }

  private pushFeed(icon: string, user: string, text: string, color: string): void {
    this.feed.push({ id: this.nextId++, icon, user, text, color, at: this.now });
    if (this.feed.length > FEED_MAX) this.feed.shift();
  }

  private pushAlert(a: Omit<AlertItem, 'id' | 'startedAt'>): void {
    this.alerts.push({ ...a, id: this.nextId++, startedAt: 0 });
    // Fila muito grande (rajada de presentes): descarta os mais antigos para não atrasar a live.
    while (this.alerts.length > ALERT_QUEUE_MAX) this.alerts.shift();
  }

  private updateAlerts(now: number): void {
    const cur = this.currentAlert;
    if (cur && now - cur.startedAt >= cur.duration) this.currentAlert = null;
    if (!this.currentAlert && this.alerts.length > 0) {
      const next = this.alerts.shift()!;
      next.startedAt = now;
      this.currentAlert = next;
    }
  }

  /** Posição (em pixels do canvas) do centro de uma célula; usa o layout do renderizador. */
  cellCenter: (x: number, y: number) => { x: number; y: number } = (x, y) => ({ x, y });
  canvasCenterX = (): number => 540;

  burst(x: number, y: number, n: number, colors: string[]): void {
    for (let i = 0; i < n; i++) {
      if (this.particles.length >= PARTICLE_MAX) this.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const sp = 120 + Math.random() * 360;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 80,
        life: 0,
        max: 500 + Math.random() * 500,
        size: 5 + Math.random() * 8,
        color: colors[i % colors.length]!,
      });
    }
  }

  private updateParticles(dt: number): void {
    const s = dt / 1000;
    for (const p of this.particles) {
      p.life += dt;
      p.vy += 700 * s;
      p.x += p.vx * s;
      p.y += p.vy * s;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
  }
}

export { DIRECTION_ARROW };
