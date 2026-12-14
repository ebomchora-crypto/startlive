export type BoardSize = 'small' | 'medium' | 'large';
export type Autopilot = 'off' | 'safe' | 'full';
export type BigGiftEffect = 'speed' | 'shield' | 'apples' | 'random';

/** Dimensões pares: permitem um ciclo hamiltoniano (caminho que cobre todas as casas) para o piloto automático. */
export const BOARD_PRESETS: Record<BoardSize, { cols: number; rows: number; label: string }> = {
  small: { cols: 12, rows: 14, label: 'Pequeno (12×14)' },
  medium: { cols: 14, rows: 18, label: 'Médio (14×18)' },
  large: { cols: 18, rows: 22, label: 'Grande (18×22)' },
};

export interface GameSettings {
  /** Passos da cobra por segundo. */
  speed: number;
  board: BoardSize;
  /** Janela de votação dos comandos, em ms. */
  voteWindowMs: number;
  sound: boolean;
  /** Se falso, presentes só geram alerta/ranking e não afetam o jogo. */
  giftEffects: boolean;
  bigGiftEffect: BigGiftEffect;
  /** Valor mínimo (moedas) para o presente ser considerado "grande". */
  bigGiftMinCoins: number;
  /** off = só o chat; safe = chat + evita jogadas fatais; full = chat manda, IA joga e persegue maçãs no resto do tempo. */
  autopilot: Autopilot;
}

export const DEFAULT_SETTINGS: GameSettings = {
  speed: 8,
  board: 'small',
  voteWindowMs: 1000,
  sound: true,
  giftEffects: true,
  bigGiftEffect: 'random',
  bigGiftMinCoins: 100,
  autopilot: 'full',
};

export const SETTINGS_LIMITS = {
  speed: { min: 2, max: 14 },
  voteWindowMs: { min: 300, max: 5000 },
  bigGiftMinCoins: { min: 1, max: 100000 },
} as const;

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Aceita qualquer entrada (JSON do disco, mensagem WS, localStorage) e devolve configurações válidas. */
export function sanitizeSettings(input: unknown): GameSettings {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    speed: clampNum(o.speed, SETTINGS_LIMITS.speed.min, SETTINGS_LIMITS.speed.max, d.speed),
    board: o.board === 'small' || o.board === 'medium' || o.board === 'large' ? o.board : d.board,
    voteWindowMs: Math.round(
      clampNum(o.voteWindowMs, SETTINGS_LIMITS.voteWindowMs.min, SETTINGS_LIMITS.voteWindowMs.max, d.voteWindowMs),
    ),
    sound: typeof o.sound === 'boolean' ? o.sound : d.sound,
    giftEffects: typeof o.giftEffects === 'boolean' ? o.giftEffects : d.giftEffects,
    bigGiftEffect:
      o.bigGiftEffect === 'speed' ||
      o.bigGiftEffect === 'shield' ||
      o.bigGiftEffect === 'apples' ||
      o.bigGiftEffect === 'random'
        ? o.bigGiftEffect
        : d.bigGiftEffect,
    autopilot: o.autopilot === 'off' || o.autopilot === 'safe' || o.autopilot === 'full' ? o.autopilot : d.autopilot,
    bigGiftMinCoins: Math.round(
      clampNum(o.bigGiftMinCoins, SETTINGS_LIMITS.bigGiftMinCoins.min, SETTINGS_LIMITS.bigGiftMinCoins.max, d.bigGiftMinCoins),
    ),
  };
}
