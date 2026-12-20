import { BOARD_PRESETS, type GameSettings } from '../config';
import { giftPoints, type GiftEffect } from '../gifts';
import { DELTA, DIRECTIONS, OPPOSITE, type Direction, type Point } from '../types';

export type AppleKind = 'normal' | 'golden';
export interface Apple extends Point {
  kind: AppleKind;
}
export type GamePhase = 'playing' | 'gameover' | 'ended';

/** Bomba temporária: fatal como uma parede até `life` chegar a 0. */
export interface Bomb extends Point {
  /** ms restantes. */
  life: number;
}

/** Efeitos visuais/sonoros que o renderizador consome (drainFx). */
export type FxEvent =
  | { type: 'eat'; x: number; y: number; golden: boolean }
  | { type: 'gameover'; score: number; size: number; record: boolean; won: boolean }
  | { type: 'restart' }
  | { type: 'protected'; by: 'shield' | 'life'; x: number; y: number }
  | { type: 'apples'; amount: number; user: string }
  | { type: 'bombs'; amount: number; user: string }
  | { type: 'live-ended'; user: string }
  | { type: 'golden-spawn' }
  | { type: 'life'; lives: number; max: boolean }
  | { type: 'grow'; amount: number }
  | { type: 'vote-result'; winner: Direction | null };

export interface VoteResult {
  winner: Direction | null;
  counts: Record<Direction, number>;
  /** Tempo do relógio do motor em que a votação fechou. */
  at: number;
}

export const GAME_OVER_DELAY_MS = 5000;
/** Contagem "Prepare-se" no início de cada rodada (a cobra fica parada; votos já valem). */
export const READY_DELAY_MS = 3000;
/** Coluna da cabeça no início: perto da borda esquerda, indo para a direita, para sobrar espaço de reação. */
export const START_X = 3;
export const MAX_LIVES = 3;
export const LIKES_PER_GOLDEN = 100;
export const GOLDEN_POINTS = 5;
export const SPEED_EFFECT_MS = 10_000;
export const SPEED_EFFECT_FACTOR = 1.8;
export const SHIELD_EFFECT_MS = 30_000;
export const BOMB_LIFE_MS = 15_000;
export const BOMB_MIN_DISTANCE = 4;
/** Limites por tabuleiro (fração das casas) para um presente/combo não lotar o jogo. */
export const MAX_APPLE_FRACTION = 0.2;
export const MAX_BOMB_FRACTION = 0.18;
export const MAX_GOLDEN_ON_BOARD = 3;
export const INITIAL_LENGTH = 3;
const CONTRIB_COMMAND = 1;
const MAX_GIFT_POINTS = 200;
/** Fila de maçãs/bombas de presentes que ainda não couberam no tabuleiro. */
const MAX_PENDING = 400;
const BOMBS_PER_FLUSH_GIFT = 12;
const BOMBS_PER_TICK = 2;

function emptyCounts(): Record<Direction, number> {
  return { up: 0, down: 0, left: 0, right: 0 };
}

interface Vote {
  dir: Direction;
  seq: number;
}

export interface EngineOptions {
  settings: GameSettings;
  /** Retorna número em [0,1). Injetável para testes determinísticos. */
  rng?: () => number;
  /** Duração da contagem inicial de cada rodada. Padrão: READY_DELAY_MS. */
  readyMs?: number;
  /** Ritmo levemente irregular entre os passos (parece gente jogando). Desligado por padrão para manter os testes exatos. */
  humanTiming?: boolean;
}

export class SnakeEngine {
  settings: GameSettings;
  cols = 0;
  rows = 0;

  phase: GamePhase = 'playing';
  /** Verdadeiro quando a rodada terminou com o tabuleiro cheio (jogo zerado). */
  won = false;
  snake: Point[] = [];
  /** Posição dos segmentos antes do último passo (para interpolação visual). */
  prevSnake: Point[] = [];
  dir: Direction = 'right';
  apples: Apple[] = [];
  bombs: Bomb[] = [];
  /** Quem mandou a Galáxia (fase 'ended'). */
  endedBy: string | null = null;

  score = 0;
  record = 0;
  lastScore = 0;
  lastWasRecord = false;
  lives = 0;
  /** ms restantes de escudo / turbo (0 = inativo). */
  shieldLeft = 0;
  speedLeft = 0;

  /** Tempo de rodada atual e de sessão (ms). */
  roundTime = 0;
  sessionTime = 0;
  gameOverLeft = 0;
  /** ms restantes da contagem inicial (cobra parada). */
  readyLeft = 0;
  rounds = 0;

  /** Votação atual. */
  votes = new Map<string, Vote>();
  roundEndsAt: number | null = null;
  lastVote: VoteResult | null = null;
  pendingDir: Direction | null = null;
  /** Maçãs/bombas de presentes esperando espaço no tabuleiro. */
  pendingApples = 0;
  pendingBombs = 0;
  pendingVoters: string[] = [];

  /** Relógio interno do motor (ms), avança só em playing. */
  clock = 0;
  /** Progresso (0..1) até o próximo passo, para animação suave. */
  alpha = 0;

  private acc = 0;
  private growPending = 0;
  /** Passos desde a última maçã (detecta laços do piloto). */
  private stepsSinceEat = 0;
  private humanTiming = false;
  private jitter = 1;
  /** Passos em que o "jogador" ainda não reagiu à maçã nova (segue reto). */
  private hesitate = 0;
  private likeCounter = 0;
  private voteSeq = 0;
  /** Até esse instante (relógio do motor) a direção votada pelo chat tem prioridade sobre a IA. */
  private commandUntil = 0;
  private fx: FxEvent[] = [];
  private contrib = new Map<string, number>();
  private rng: () => number;
  private readyMs: number;

  constructor(opts: EngineOptions) {
    this.settings = opts.settings;
    this.rng = opts.rng ?? Math.random;
    this.readyMs = opts.readyMs ?? READY_DELAY_MS;
    this.humanTiming = opts.humanTiming ?? false;
    this.resetRound(false);
  }

  /* ------------------------------------------------------------------ */
  /* API pública                                                         */
  /* ------------------------------------------------------------------ */

  /** Tempo de um passo em ms, considerando o turbo. */
  get stepMs(): number {
    const base = (1000 / this.settings.speed) * this.jitter;
    return this.speedLeft > 0 ? base / SPEED_EFFECT_FACTOR : base;
  }

  get size(): number {
    return this.snake.length;
  }

  get head(): Point {
    return this.snake[0]!;
  }

  applySettings(next: GameSettings): void {
    const prev = this.settings;
    this.settings = next;
    if (prev.board !== next.board) {
      this.resetRound(false);
      if (this.phase === 'gameover') this.phase = 'playing';
    }
  }

  /** Registra o voto de um espectador. Um voto por usuário por rodada (o último vale). */
  vote(user: string, dir: Direction): boolean {
    if (this.phase !== 'playing') return false;
    if (this.roundEndsAt === null) this.roundEndsAt = this.clock + this.acc + this.settings.voteWindowMs;
    this.votes.set(user, { dir, seq: this.voteSeq++ });
    return true;
  }

  /** Contagem da votação em andamento. */
  voteCounts(): Record<Direction, number> {
    const counts = emptyCounts();
    for (const v of this.votes.values()) counts[v.dir]++;
    return counts;
  }

  /** Avança o jogo em `dtMs` milissegundos de tempo real. */
  advance(dtMs: number): void {
    if (dtMs <= 0) return;
    if (this.phase === 'ended') {
      this.sessionTime += dtMs; // live encerrada: tudo parado até o painel reiniciar
      return;
    }
    if (this.phase === 'gameover') {
      this.gameOverLeft -= dtMs;
      this.sessionTime += dtMs;
      if (this.gameOverLeft <= 0) this.restart();
      return;
    }

    if (this.readyLeft > 0) {
      // Contagem inicial: cobra parada, mas os votos já são aceitos.
      const used = Math.min(this.readyLeft, dtMs);
      this.readyLeft -= used;
      this.sessionTime += used;
      dtMs -= used; // o que sobrar do quadro já conta como jogo
      if (dtMs <= 0) return;
    }

    this.acc += dtMs;
    // Limita passos por chamada: se a aba ficou em segundo plano, não "recupera" minutos de uma vez.
    let guard = 0;
    while (this.phase === 'playing' && this.acc >= this.stepMs && guard++ < 40) {
      const ms = this.stepMs;
      this.acc -= ms;
      this.tick(ms);
      if (this.humanTiming) this.jitter = 0.9 + this.rng() * 0.2;
    }
    if (guard >= 40) this.acc = 0;
    this.alpha = this.phase === 'playing' ? Math.min(1, this.acc / this.stepMs) : 1;
  }

  /** Presente: aplica o efeito da tabela (maçãs, bombas, as duas ou fim da live) multiplicado pela quantidade. */
  gift(user: string, effect: GiftEffect, count = 1): void {
    const n = Math.max(1, Math.min(9999, Math.floor(count)));
    this.addContribution(user, giftPoints(effect, n, MAX_GIFT_POINTS));
    if (!this.settings.giftEffects || this.phase !== 'playing') return;

    if (effect.end) {
      this.phase = 'ended';
      this.endedBy = user;
      this.votes.clear();
      this.roundEndsAt = null;
      this.alpha = 1;
      this.fx.push({ type: 'live-ended', user });
      return;
    }
    // O que não cabe no tabuleiro agora fica na fila e entra aos poucos (nada se perde).
    this.pendingApples = Math.min(MAX_PENDING, this.pendingApples + Math.max(0, effect.apples) * n);
    this.pendingBombs = Math.min(MAX_PENDING, this.pendingBombs + Math.max(0, effect.bombs) * n);
    const a = this.flushApples();
    const b = this.flushBombs(BOMBS_PER_FLUSH_GIFT);
    if (a > 0) this.fx.push({ type: 'apples', amount: a, user });
    if (b > 0) this.fx.push({ type: 'bombs', amount: b, user });
  }

  /** Novo seguidor: +1 vida extra, no máximo 3. Retorna se ganhou vida. */
  follow(_user: string): boolean {
    if (this.lives >= MAX_LIVES) {
      this.fx.push({ type: 'life', lives: this.lives, max: true });
      return false;
    }
    this.lives++;
    this.fx.push({ type: 'life', lives: this.lives, max: this.lives >= MAX_LIVES });
    return true;
  }

  /** Likes acumulam; a cada 100 aparece uma maçã dourada. */
  likes(count: number): void {
    if (count <= 0) return;
    this.likeCounter += Math.floor(count);
    while (this.likeCounter >= LIKES_PER_GOLDEN) {
      this.likeCounter -= LIKES_PER_GOLDEN;
      if (this.phase === 'playing' && this.spawnApple('golden')) {
        this.fx.push({ type: 'golden-spawn' });
      }
    }
  }

  /** Quantos likes faltam para a próxima maçã dourada. */
  get likesToGolden(): number {
    return LIKES_PER_GOLDEN - this.likeCounter;
  }

  leaderboard(n = 5): { user: string; points: number }[] {
    return [...this.contrib.entries()]
      .map(([user, points]) => ({ user, points }))
      .sort((a, b) => b.points - a.points || a.user.localeCompare(b.user))
      .slice(0, n);
  }

  drainFx(): FxEvent[] {
    if (this.fx.length === 0) return this.fx;
    const out = this.fx;
    this.fx = [];
    return out;
  }

  /** Reinicia a rodada (mantém recorde, ranking e vidas). */
  restart(): void {
    this.resetRound(true);
  }

  /** Posiciona uma maçã numa célula específica (útil em testes e efeitos). */
  placeApple(x: number, y: number, kind: AppleKind = 'normal'): void {
    this.apples = this.apples.filter((a) => !(a.x === x && a.y === y));
    this.apples.push({ x, y, kind });
  }

  /* ------------------------------------------------------------------ */
  /* Internos                                                            */
  /* ------------------------------------------------------------------ */

  private resetRound(emitFx: boolean): void {
    const preset = BOARD_PRESETS[this.settings.board];
    this.cols = preset.cols;
    this.rows = preset.rows;
    const cy = Math.floor((this.rows - 1) / 2);
    this.snake = [];
    for (let i = 0; i < INITIAL_LENGTH; i++) this.snake.push({ x: START_X - i, y: cy });
    this.prevSnake = this.snake.map((p) => ({ ...p }));
    this.dir = 'right';
    this.apples = [];
    this.bombs = [];
    this.pendingApples = 0;
    this.pendingBombs = 0;
    this.endedBy = null;
    this.score = 0;
    this.shieldLeft = 0;
    this.speedLeft = 0;
    this.roundTime = 0;
    this.growPending = 0;
    this.stepsSinceEat = 0;
    this.votes.clear();
    this.roundEndsAt = null;
    this.pendingDir = null;
    this.pendingVoters = [];
    this.lastVote = null;
    this.acc = 0;
    this.alpha = 0;
    this.phase = 'playing';
    this.won = false;
    this.commandUntil = 0;
    this.gameOverLeft = 0;
    this.readyLeft = this.readyMs;
    this.spawnApple('normal');
    if (emitFx) {
      this.rounds++;
      this.fx.push({ type: 'restart' });
    }
  }

  private tick(ms: number): void {
    this.clock += ms;
    this.roundTime += ms;
    this.sessionTime += ms;
    if (this.speedLeft > 0) this.speedLeft = Math.max(0, this.speedLeft - ms);
    if (this.shieldLeft > 0) this.shieldLeft = Math.max(0, this.shieldLeft - ms);
    if (this.bombs.length > 0) {
      for (const b of this.bombs) b.life -= ms;
      this.bombs = this.bombs.filter((b) => b.life > 0);
    }
    if (this.pendingApples > 0) this.flushApples();
    if (this.pendingBombs > 0) this.flushBombs(BOMBS_PER_TICK);

    if (this.roundEndsAt !== null && this.clock >= this.roundEndsAt) this.closeVoteRound();
    this.step();
  }

  private closeVoteRound(): void {
    const counts = this.voteCounts();
    const winner = this.pickWinner();
    this.lastVote = { winner, counts, at: this.clock };
    this.pendingDir = winner;
    this.pendingVoters = winner
      ? [...this.votes.entries()].filter(([, v]) => v.dir === winner).map(([u]) => u)
      : [];
    this.votes.clear();
    this.roundEndsAt = null;
    this.fx.push({ type: 'vote-result', winner });
  }

  /** Direção mais votada. Empate: vence quem atingiu a contagem máxima primeiro. */
  private pickWinner(): Direction | null {
    if (this.votes.size === 0) return null;
    const seqs: Record<Direction, number[]> = { up: [], down: [], left: [], right: [] };
    for (const v of this.votes.values()) seqs[v.dir].push(v.seq);
    let best: Direction | null = null;
    let bestCount = 0;
    let bestReached = Infinity;
    for (const d of DIRECTIONS) {
      const list = seqs[d].sort((a, b) => a - b);
      if (list.length === 0) continue;
      const reached = list[list.length - 1]!; // quando a contagem final foi completada
      if (list.length > bestCount || (list.length === bestCount && reached < bestReached)) {
        best = d;
        bestCount = list.length;
        bestReached = reached;
      }
    }
    return best;
  }

  private step(): void {
    // Aplica a direção vencedora, nunca invertendo 180°.
    let voted: Direction | null = null;
    const voters = this.pendingVoters;
    if (this.pendingDir) {
      if (this.pendingDir !== OPPOSITE[this.dir]) {
        voted = this.pendingDir;
        this.dir = this.pendingDir;
      }
      this.pendingDir = null;
      this.pendingVoters = [];
    }

    // Piloto automático: o chat manda, a IA só impede jogadas fatais (e, no modo "full", persegue maçãs).
    if (this.settings.autopilot !== 'off') {
      const commanded = voted !== null || this.clock < this.commandUntil;
      const prefer = this.settings.autopilot === 'safe' || commanded;
      this.dir = this.autoSteer(prefer);
    }
    if (voted && this.dir === voted) {
      for (const u of voters) this.addContribution(u, CONTRIB_COMMAND);
      this.commandUntil = this.clock + Math.max(1500, this.settings.voteWindowMs * 1.5);
    }

    let target = this.nextHead(this.dir);
    if (this.isFatal(target)) {
      const alt = this.safeAlternative();
      const protectedBy = alt ? (this.shieldLeft > 0 ? 'shield' : this.lives > 0 ? 'life' : null) : null;
      if (!alt || !protectedBy) {
        this.die();
        return;
      }
      if (protectedBy === 'shield') this.shieldLeft = 0;
      else this.lives--;
      this.fx.push({ type: 'protected', by: protectedBy, x: this.head.x, y: this.head.y });
      this.dir = alt;
      target = this.nextHead(alt);
    }

    this.prevSnake = this.snake.map((p) => ({ ...p }));
    this.stepsSinceEat++;
    this.snake.unshift(target);

    const appleIdx = this.apples.findIndex((a) => a.x === target.x && a.y === target.y);
    if (appleIdx >= 0) {
      const apple = this.apples[appleIdx]!;
      this.apples.splice(appleIdx, 1);
      this.stepsSinceEat = 0;
      this.score += apple.kind === 'golden' ? 5 : 1;
      this.growPending += 1;
      this.fx.push({ type: 'eat', x: apple.x, y: apple.y, golden: apple.kind === 'golden' });
      if (!this.apples.some((a) => a.kind === 'normal')) this.spawnApple('normal');
    }

    if (this.growPending > 0) {
      this.growPending--;
    } else {
      this.snake.pop();
    }

    if (this.snake.length >= this.cols * this.rows) this.die(true);
  }

  /**
   * Piloto automático. Prioridade:
   * 1. comando do chat (quando `preferCurrent`), se a jogada não for fatal e não encurralar a cobra;
   * 2. caminho MAIS CURTO até a maçã (BFS considerando o corpo que vai saindo do lugar e as bombas),
   *    desde que, simulando a cobra percorrendo esse caminho, a cabeça ainda alcance a própria cauda;
   * 3. senão, jogada segura que mais se afasta da cauda (ganha tempo até abrir um caminho).
   */
  private autoSteer(preferCurrent: boolean): Direction {
    const opts = DIRECTIONS.filter((d) => d !== OPPOSITE[this.dir]);
    const evals = opts.filter((d) => !this.isFatal(this.nextHead(d))).map((d) => this.evaluate(d));
    if (evals.length === 0) return this.dir; // sem saída: o fluxo normal trata (vida/escudo/game over)
    let pool = evals.filter((e) => e.tailReachable);
    if (pool.length === 0) {
      const maxArea = Math.max(...evals.map((e) => e.area));
      pool = evals.filter((e) => e.area === maxArea);
    }
    if (preferCurrent) {
      const cur = pool.find((e) => e.dir === this.dir);
      if (cur) return cur.dir;
    }

    // Segue a maçã pelo caminho mais curto (douradas valem uns passos a mais de caminho).
    {
      const { dist, parent } = this.bfsFromHead();
      const { cols } = this;
      const targets = this.apples
        .map((a) => ({ a, d: dist[a.y * cols + a.x]! }))
        .filter((t) => t.d > 0)
        .sort((x, y) => x.d - (x.a.kind === 'golden' ? 3 : 0) - (y.d - (y.a.kind === 'golden' ? 3 : 0)))
        .slice(0, 4);
      // Jogo "humano": segue reto, vira uma vez só, às vezes vira tarde e dá uma voltinha.
      const nearest = targets[0];
      if (nearest) {
        const fill = this.snake.length / (this.cols * this.rows);
        // Só "erra" a maçã quando está MUITO difícil (cobra ocupando mais da metade do tabuleiro) e ainda sobra espaço seguro.
        if (fill > 0.55 && nearest.d === 1 && this.rng() < 0.35) {
          const miss = pool.filter((p) => p.tailReachable && p.area > this.snake.length * 1.1 && this.bfsStep(p.dir, nearest.a) === false);
          if (miss.length) return miss[Math.floor(this.rng() * miss.length)]!.dir;
        }
        // Jogo "humano" (curvas, hesitação) só enquanto há espaço de sobra; apertado, usa o caminho seguro.
        const human = fill <= 0.35 ? this.humanPick(pool, nearest.a, nearest.d) : null;
        if (human) return human;
      }
      for (const t of targets) {
        const path: Point[] = [];
        let cur = t.a.y * cols + t.a.x;
        const headIdx = this.head.y * cols + this.head.x;
        while (cur !== headIdx && cur >= 0) {
          path.push({ x: cur % cols, y: Math.floor(cur / cols) });
          cur = parent[cur]!;
        }
        path.reverse();
        const first = path[0];
        if (!first) continue;
        const dir = DIRECTIONS.find((d) => {
          const n = this.nextHead(d);
          return n.x === first.x && n.y === first.y;
        });
        if (!dir || dir === OPPOSITE[this.dir] || this.isFatal(this.nextHead(dir))) continue;
        if (this.safeAfterPath(path)) return dir;
      }
    }

    // Sem caminho seguro até uma maçã: se afasta da cauda para ganhar tempo (ou usa a maior área).
    pool.sort((a, b) => b.tailDist - a.tailDist || b.area - a.area);
    // Preso num laço sem comer há muito tempo: sorteia entre as jogadas seguras para sair da rotina.
    if (this.stepsSinceEat > this.cols * this.rows * 2 && pool.length > 1) {
      return pool[Math.floor(this.rng() * pool.length)]!.dir;
    }
    return pool[0]!.dir;
  }

  /**
   * Escolha que imita uma pessoa: anda em linha reta enquanto se aproxima da maçã, faz poucas curvas
   * (em vez do "degrau" perfeito do caminho mais curto) e, de vez em quando, passa do ponto de virar.
   * Só usa jogadas que o piloto já considera seguras (`pool`); sem caminho livre cai no BFS.
   */
  private humanPick(pool: { dir: Direction; area: number; tailReachable: boolean }[], apple: Point, bfsDist: number): Direction | null {
    const h = this.head;
    const dx = apple.x - h.x;
    const dy = apple.y - h.y;
    const manh = Math.abs(dx) + Math.abs(dy);
    if (bfsDist > manh + 2) return null; // há obstáculo no meio: deixa o BFS contornar
    const safe = new Set(pool.filter((e) => e.tailReachable && e.area > this.snake.length * 2).map((e) => e.dir));
    const closer = (d: Direction): boolean => {
      const n = this.nextHead(d);
      return Math.abs(apple.x - n.x) + Math.abs(apple.y - n.y) < manh;
    };
    const toward = DIRECTIONS.filter((d) => d !== OPPOSITE[this.dir] && safe.has(d) && closer(d));
    if (toward.length === 0) return null;
    // Acabou de comer ou a maçã é nova: demora uns passos para "enxergar" e reagir, seguindo reto.
    if (this.stepsSinceEat === 0 && this.hesitate === 0 && this.rng() < 0.35) this.hesitate = 1 + Math.floor(this.rng() * 2);
    if (this.hesitate > 0) {
      this.hesitate--;
      // Só segue reto sem pensar se ainda dá para voltar à própria cauda e sobra espaço (nunca vira armadilha).
      const cur = pool.find((p) => p.dir === this.dir);
      if (cur && cur.tailReachable && cur.area > this.snake.length * 1.5) return this.dir;
    }
    if (toward.includes(this.dir)) return this.dir; // reto enquanto aproxima
    // Alinhado no eixo atual: às vezes passa do ponto de virar (dá a voltinha de quem reage atrasado).
    const along = this.dir === 'left' || this.dir === 'right' ? dx : dy;
    const across = this.dir === 'left' || this.dir === 'right' ? dy : dx;
    if (along === 0 && Math.abs(across) >= 2 && this.rng() < 0.25) {
      const cur = pool.find((p) => p.dir === this.dir);
      if (cur && cur.tailReachable && cur.area > this.snake.length * 1.5) return this.dir;
    }
    if (toward.length === 1) return toward[0]!;
    // Dois jeitos de se aproximar: costuma resolver primeiro o eixo mais longe.
    const horiz = toward.filter((d) => d === 'left' || d === 'right');
    const vert = toward.filter((d) => d === 'up' || d === 'down');
    const preferH = Math.abs(dx) >= Math.abs(dy);
    const first = preferH ? horiz : vert;
    const second = preferH ? vert : horiz;
    const pickFrom = this.rng() < 0.7 && first.length ? first : second.length ? second : first;
    return pickFrom[0] ?? null;
  }

  /** true se andar em `dir` coloca a cabeça em cima da maçã. */
  private bfsStep(dir: Direction, apple: Point): boolean {
    const n = this.nextHead(dir);
    return n.x === apple.x && n.y === apple.y;
  }

  /** Tempo (em passos) até cada casa do corpo/bombas ficar livre. */
  private freeTimes(): Int32Array {
    const { cols, rows } = this;
    const t = new Int32Array(cols * rows);
    const L = this.snake.length;
    for (let i = 0; i < L; i++) {
      const sg = this.snake[i]!;
      t[sg.y * cols + sg.x] = L - i + this.growPending;
    }
    for (const b of this.bombs) t[b.y * cols + b.x] = 1_000_000;
    return t;
  }

  /** BFS a partir da cabeça considerando que o corpo vai saindo do lugar. */
  private bfsFromHead(): { dist: Int32Array; parent: Int32Array } {
    const { cols, rows } = this;
    const free = this.freeTimes();
    const dist = new Int32Array(cols * rows).fill(-1);
    const parent = new Int32Array(cols * rows).fill(-1);
    const start = this.head.y * cols + this.head.x;
    dist[start] = 0;
    const queue = [start];
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi]!;
      const cx = cur % cols;
      const cy = (cur - cx) / cols;
      const k = dist[cur]! + 1;
      for (const d of DIRECTIONS) {
        const nx = cx + DELTA[d].x;
        const ny = cy + DELTA[d].y;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (dist[ni] !== -1 || free[ni]! > k) continue;
        dist[ni] = k;
        parent[ni] = cur;
        queue.push(ni);
      }
    }
    return { dist, parent };
  }

  /**
   * A cobra percorrendo `path` (comendo a maçã no fim) ainda consegue alcançar a própria cauda?
   * Se sim, não se encurrala. Conservador: conta todo o crescimento pendente como já ocorrido.
   */
  private safeAfterPath(path: Point[]): boolean {
    const { cols, rows } = this;
    const newLen = this.snake.length + this.growPending + 1;
    if (newLen >= cols * rows) return true; // essa maçã zera o jogo
    const segs = [...path].reverse().concat(this.snake).slice(0, newLen);
    const blocked = new Uint8Array(cols * rows);
    for (const sg of segs) blocked[sg.y * cols + sg.x] = 1;
    for (const b of this.bombs) blocked[b.y * cols + b.x] = 1;
    const tail = segs[segs.length - 1]!;
    const tailIdx = tail.y * cols + tail.x;
    const head = segs[0]!;
    const seen = new Uint8Array(cols * rows);
    const start = head.y * cols + head.x;
    seen[start] = 1;
    const queue = [start];
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi]!;
      if (cur === tailIdx) return true;
      const cx = cur % cols;
      const cy = (cur - cx) / cols;
      for (const d of DIRECTIONS) {
        const nx = cx + DELTA[d].x;
        const ny = cy + DELTA[d].y;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (seen[ni] || (blocked[ni] && ni !== tailIdx)) continue;
        seen[ni] = 1;
        queue.push(ni);
      }
    }
    return false;
  }

  /** Simula um passo na direção `dir` e mede área livre alcançável e acesso (e distância) até a cauda. */
  private evaluate(dir: Direction): { dir: Direction; area: number; tailReachable: boolean; tailDist: number } {
    const { cols, rows } = this;
    const idx = (p: Point) => p.y * cols + p.x;
    const target = this.nextHead(dir);
    const eats = this.apples.some((a) => a.x === target.x && a.y === target.y);
    const grows = eats || this.growPending > 0;
    const keep = grows ? this.snake.length : this.snake.length - 1;
    const blocked = new Uint8Array(cols * rows);
    for (let i = 0; i < keep; i++) blocked[idx(this.snake[i]!)] = 1;
    for (const b of this.bombs) blocked[b.y * cols + b.x] = 1;
    blocked[idx(target)] = 1;
    const tail = keep > 0 ? this.snake[keep - 1]! : target;
    const tailIdx = idx(tail);

    const dist = new Int32Array(cols * rows).fill(-1);
    const queue: number[] = [idx(target)];
    dist[idx(target)] = 0;
    let area = 0;
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi]!;
      const cx = cur % cols;
      const cy = (cur - cx) / cols;
      for (const d of DIRECTIONS) {
        const nx = cx + DELTA[d].x;
        const ny = cy + DELTA[d].y;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const ni = ny * cols + nx;
        if (dist[ni] !== -1) continue;
        if (blocked[ni] && ni !== tailIdx) continue; // a cauda vai sair do lugar
        dist[ni] = dist[cur]! + 1;
        if (ni !== tailIdx) area++;
        queue.push(ni);
      }
    }
    return { dir, area, tailReachable: dist[tailIdx]! >= 0, tailDist: dist[tailIdx]! };
  }

  private nextHead(dir: Direction): Point {
    const d = DELTA[dir];
    return { x: this.head.x + d.x, y: this.head.y + d.y };
  }

  private isFatal(p: Point): boolean {
    if (p.x < 0 || p.y < 0 || p.x >= this.cols || p.y >= this.rows) return true;
    if (this.bombs.some((b) => b.x === p.x && b.y === p.y)) return true;
    // Se a cobra não vai crescer neste passo, a cauda libera a célula.
    const ignoreTail = this.growPending === 0 && !this.apples.some((a) => a.x === p.x && a.y === p.y);
    const limit = ignoreTail ? this.snake.length - 1 : this.snake.length;
    for (let i = 0; i < limit; i++) {
      const s = this.snake[i]!;
      if (s.x === p.x && s.y === p.y) return true;
    }
    return false;
  }

  /** Procura uma curva segura (esq./dir. da direção atual) para quando escudo/vida salvar a cobra. */
  private safeAlternative(): Direction | null {
    if (this.shieldLeft <= 0 && this.lives <= 0) return null;
    const options = DIRECTIONS.filter((d) => d !== this.dir && d !== OPPOSITE[this.dir]).filter(
      (d) => !this.isFatal(this.nextHead(d)),
    );
    if (options.length === 0) return null;
    return options[Math.floor(this.rng() * options.length)]!;
  }

  private die(won = false): void {
    this.phase = 'gameover';
    this.won = won;
    this.lastScore = this.score;
    this.lastWasRecord = this.score > this.record;
    if (this.score > this.record) this.record = this.score;
    this.gameOverLeft = GAME_OVER_DELAY_MS;
    this.votes.clear();
    this.roundEndsAt = null;
    this.alpha = 1;
    this.fx.push({ type: 'gameover', score: this.score, size: this.size, record: this.lastWasRecord, won });
  }

  private freeCells(minDistFromHead = 0): Point[] {
    const occ = new Set<number>();
    for (const sg of this.snake) occ.add(sg.y * this.cols + sg.x);
    for (const a of this.apples) occ.add(a.y * this.cols + a.x);
    for (const b of this.bombs) occ.add(b.y * this.cols + b.x);
    const h = this.snake[0];
    const free: Point[] = [];
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        if (occ.has(y * this.cols + x)) continue;
        if (h && Math.abs(h.x - x) + Math.abs(h.y - y) < minDistFromHead) continue;
        free.push({ x, y });
      }
    }
    return free;
  }

  private flushApples(): number {
    if (this.pendingApples <= 0) return 0;
    const added = this.spawnApples(this.pendingApples);
    this.pendingApples -= added;
    return added;
  }

  private flushBombs(max: number): number {
    if (this.pendingBombs <= 0) return 0;
    const added = this.spawnBombs(Math.min(max, this.pendingBombs));
    this.pendingBombs -= added;
    return added;
  }

  private get appleCap(): number {
    return Math.max(3, Math.floor(this.cols * this.rows * MAX_APPLE_FRACTION));
  }

  /** Espalha maçãs extras (respeitando o limite do tabuleiro). Retorna quantas apareceram. */
  private spawnApples(n: number): number {
    const cap = this.appleCap;
    let added = 0;
    while (added < n && this.apples.length < cap && this.spawnApple('normal')) added++;
    return added;
  }

  /** Planta bombas temporárias longe da cabeça. Retorna quantas apareceram. */
  private spawnBombs(n: number): number {
    const cap = Math.max(3, Math.floor(this.cols * this.rows * MAX_BOMB_FRACTION));
    const free = this.freeCells(BOMB_MIN_DISTANCE);
    let added = 0;
    while (added < n && this.bombs.length < cap && free.length > 0) {
      const i = Math.floor(this.rng() * free.length);
      const cell = free.splice(i, 1)[0]!;
      this.bombs.push({ x: cell.x, y: cell.y, life: BOMB_LIFE_MS });
      added++;
    }
    return added;
  }

  private spawnApple(kind: AppleKind): boolean {
    if (kind === 'golden' && this.apples.filter((a) => a.kind === 'golden').length >= MAX_GOLDEN_ON_BOARD) {
      return false;
    }
    const free: Point[] = [];
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        if (this.snake.some((s) => s.x === x && s.y === y)) continue;
        if (this.apples.some((a) => a.x === x && a.y === y)) continue;
        if (this.bombs.some((b) => b.x === x && b.y === y)) continue;
        free.push({ x, y });
      }
    }
    if (free.length === 0) return false;
    const cell = free[Math.floor(this.rng() * free.length)]!;
    this.apples.push({ x: cell.x, y: cell.y, kind });
    return true;
  }

  private addContribution(user: string, points: number): void {
    this.contrib.set(user, (this.contrib.get(user) ?? 0) + points);
  }
}
