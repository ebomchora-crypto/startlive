import { BOARD_PRESETS, type GameSettings } from '../config';
import { DELTA, DIRECTIONS, OPPOSITE, type Direction, type Point } from '../types';

export type AppleKind = 'normal' | 'golden';
export interface Apple extends Point {
  kind: AppleKind;
}
export type GamePhase = 'playing' | 'gameover';
export type BigEffect = 'speed' | 'shield' | 'apples';

/** Efeitos visuais/sonoros que o renderizador consome (drainFx). */
export type FxEvent =
  | { type: 'eat'; x: number; y: number; golden: boolean }
  | { type: 'gameover'; score: number; size: number; record: boolean; won: boolean }
  | { type: 'restart' }
  | { type: 'protected'; by: 'shield' | 'life'; x: number; y: number }
  | { type: 'effect'; effect: BigEffect }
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
export const APPLE_RAIN_COUNT = 6;
export const MAX_GOLDEN_ON_BOARD = 3;
export const MAX_GROW_PER_GIFT = 5;
export const INITIAL_LENGTH = 3;
const CONTRIB_COMMAND = 1;
const CONTRIB_SMALL_GIFT = 5;
const CONTRIB_BIG_GIFT = 15;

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
  pendingVoters: string[] = [];

  /** Relógio interno do motor (ms), avança só em playing. */
  clock = 0;
  /** Progresso (0..1) até o próximo passo, para animação suave. */
  alpha = 0;

  private acc = 0;
  private growPending = 0;
  private likeCounter = 0;
  private voteSeq = 0;
  /** Até esse instante (relógio do motor) a direção votada pelo chat tem prioridade sobre a IA. */
  private commandUntil = 0;
  private fx: FxEvent[] = [];
  private contrib = new Map<string, number>();
  private rng: () => number;
  private readyMs: number;
  /** Posição de cada casa no ciclo hamiltoniano (null se o tabuleiro não permitir). */
  private cycleIdx: Int32Array | null = null;

  constructor(opts: EngineOptions) {
    this.settings = opts.settings;
    this.rng = opts.rng ?? Math.random;
    this.readyMs = opts.readyMs ?? READY_DELAY_MS;
    this.resetRound(false);
  }

  /* ------------------------------------------------------------------ */
  /* API pública                                                         */
  /* ------------------------------------------------------------------ */

  /** Tempo de um passo em ms, considerando o turbo. */
  get stepMs(): number {
    const base = 1000 / this.settings.speed;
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
    }
    if (guard >= 40) this.acc = 0;
    this.alpha = this.phase === 'playing' ? Math.min(1, this.acc / this.stepMs) : 1;
  }

  /** Presente: pequeno cresce a cobra, grande dispara o efeito configurado. */
  gift(user: string, tier: 'small' | 'big', count = 1): void {
    this.addContribution(user, tier === 'big' ? CONTRIB_BIG_GIFT : CONTRIB_SMALL_GIFT);
    if (!this.settings.giftEffects || this.phase !== 'playing') return;

    if (tier === 'small') {
      const amount = Math.max(1, Math.min(MAX_GROW_PER_GIFT, Math.floor(count)));
      this.growPending += amount;
      this.fx.push({ type: 'grow', amount });
      return;
    }
    this.startBigEffect(this.pickBigEffect());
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
    this.buildCycle();
    // Linha par: o ciclo percorre as colunas 1..N para a direita nessa linha, alinhado com a cobra inicial.
    let cy = Math.floor((this.rows - 1) / 2);
    if (cy % 2 === 1) cy--;
    this.snake = [];
    for (let i = 0; i < INITIAL_LENGTH; i++) this.snake.push({ x: START_X - i, y: cy });
    this.prevSnake = this.snake.map((p) => ({ ...p }));
    this.dir = 'right';
    this.apples = [];
    this.score = 0;
    this.shieldLeft = 0;
    this.speedLeft = 0;
    this.roundTime = 0;
    this.growPending = 0;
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
      this.dir = this.cycleIdx ? this.cycleSteer(prefer) : this.autoSteer(prefer);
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
    this.snake.unshift(target);

    const appleIdx = this.apples.findIndex((a) => a.x === target.x && a.y === target.y);
    if (appleIdx >= 0) {
      const apple = this.apples[appleIdx]!;
      this.apples.splice(appleIdx, 1);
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

  /** Constrói um ciclo hamiltoniano. Requer linhas pares (ou colunas pares, via transposição). */
  private buildCycle(): void {
    const { cols, rows } = this;
    const make = (C: number, R: number): Point[] | null => {
      if (R % 2 !== 0 || C < 2) return null;
      const out: Point[] = [];
      for (let x = 0; x < C; x++) out.push({ x, y: 0 });
      for (let y = 1; y < R; y++) {
        if (y % 2 === 1) for (let x = C - 1; x >= 1; x--) out.push({ x, y });
        else for (let x = 1; x < C; x++) out.push({ x, y });
      }
      for (let y = R - 1; y >= 1; y--) out.push({ x: 0, y });
      return out;
    };
    let cells = make(cols, rows);
    if (!cells) {
      const t = make(rows, cols);
      cells = t ? t.map((p) => ({ x: p.y, y: p.x })) : null;
    }
    if (!cells) {
      this.cycleIdx = null;
      return;
    }
    const idx = new Int32Array(cols * rows);
    cells.forEach((p, i) => (idx[p.y * cols + p.x] = i));
    this.cycleIdx = idx;
  }

  /**
   * Piloto com ciclo hamiltoniano + atalhos seguros: seguir o ciclo nunca mata; atalhos só são
   * permitidos se a cabeça continuar "atrás" da cauda no ciclo (sobra espaço). Isso garante
   * que a cobra nunca se encurrala e, jogando tempo suficiente, enche o tabuleiro (zera o jogo).
   * O chat (direção atual, quando `preferCurrent`) vale sempre que o movimento for seguro.
   */
  private cycleSteer(preferCurrent: boolean): Direction {
    const cyc = this.cycleIdx!;
    const { cols } = this;
    const N = cols * this.rows;
    const at = (p: Point) => cyc[p.y * cols + p.x]!;
    const fwd = (a: number, b: number) => (((b - a) % N) + N) % N;
    const h = at(this.head);
    const t = at(this.snake[this.snake.length - 1]!);
    const available = Math.max(0, fwd(h, t) - 1);

    // maçã alvo: a mais próxima à frente no ciclo (dourada conta como 3 casas mais perto)
    let target = h;
    let best = Infinity;
    for (const a of this.apples) {
      const dd = fwd(h, cyc[a.y * cols + a.x]!) - (a.kind === 'golden' ? 3 : 0);
      if (dd < best) {
        best = dd;
        target = cyc[a.y * cols + a.x]!;
      }
    }

    type Cand = { dir: Direction; toApple: number };
    const legal: Cand[] = [];
    for (const d of DIRECTIONS) {
      if (d === OPPOSITE[this.dir]) continue;
      const n = this.nextHead(d);
      if (this.isFatal(n)) continue;
      const ni = at(n);
      const step = fwd(h, ni);
      const eats = this.apples.some((a) => a.x === n.x && a.y === n.y);
      const margin = 1 + this.growPending + (eats ? 1 : 0);
      if (step === 1 || (step >= 1 && step <= available - margin)) legal.push({ dir: d, toApple: fwd(ni, target) });
    }
    if (legal.length === 0) return this.dir; // sem saída segura: o fluxo normal trata
    if (preferCurrent && legal.some((c) => c.dir === this.dir)) return this.dir;
    legal.sort((a, b) => a.toApple - b.toApple);
    return legal[0]!.dir;
  }

  /**
   * Escolhe a direção segura. Descarta jogadas fatais e, entre as restantes, prefere as que mantêm
   * um caminho até a própria cauda (evita se encurralar). `preferCurrent` mantém a direção atual
   * quando ela é segura; senão vai pela rota mais curta até uma maçã.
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
    pool.sort((a, b) => a.appleDist - b.appleDist || b.area - a.area);
    return pool[0]!.dir;
  }

  /** Simula um passo na direção `dir` e mede área livre alcançável, acesso à cauda e distância até maçãs. */
  private evaluate(dir: Direction): { dir: Direction; area: number; tailReachable: boolean; appleDist: number } {
    const { cols, rows } = this;
    const idx = (p: Point) => p.y * cols + p.x;
    const target = this.nextHead(dir);
    const eats = this.apples.some((a) => a.x === target.x && a.y === target.y);
    const grows = eats || this.growPending > 0;
    const keep = grows ? this.snake.length : this.snake.length - 1;
    const blocked = new Uint8Array(cols * rows);
    for (let i = 0; i < keep; i++) blocked[idx(this.snake[i]!)] = 1;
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

    let appleDist = eats ? 0 : 1e6;
    for (const a of this.apples) {
      const dd = dist[a.y * cols + a.x]!;
      if (dd < 0) continue;
      const score = a.kind === 'golden' ? dd - 2 : dd; // maçã dourada vale a pena um pouco mais
      if (score < appleDist) appleDist = score;
    }
    return { dir, area, tailReachable: dist[tailIdx]! >= 0, appleDist };
  }

  private nextHead(dir: Direction): Point {
    const d = DELTA[dir];
    return { x: this.head.x + d.x, y: this.head.y + d.y };
  }

  private isFatal(p: Point): boolean {
    if (p.x < 0 || p.y < 0 || p.x >= this.cols || p.y >= this.rows) return true;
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

  private pickBigEffect(): BigEffect {
    const e = this.settings.bigGiftEffect;
    if (e !== 'random') return e;
    const all: BigEffect[] = ['speed', 'shield', 'apples'];
    return all[Math.floor(this.rng() * all.length)]!;
  }

  private startBigEffect(effect: BigEffect): void {
    if (effect === 'speed') this.speedLeft = SPEED_EFFECT_MS;
    else if (effect === 'shield') this.shieldLeft = SHIELD_EFFECT_MS;
    else for (let i = 0; i < APPLE_RAIN_COUNT; i++) this.spawnApple('normal');
    this.fx.push({ type: 'effect', effect });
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
