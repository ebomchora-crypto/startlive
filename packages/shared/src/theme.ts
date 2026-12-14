/** Aparência do jogo (cores, modelo da cobra, título). Tudo editável no painel. */
export type SnakeStyle = 'smooth' | 'blocks' | 'dots' | 'neon';

export const SNAKE_STYLE_LABEL: Record<SnakeStyle, string> = {
  smooth: '🐍 Cobra lisa (clássica)',
  blocks: '🟩 Blocos (retrô)',
  dots: '⚫ Bolinhas (contas)',
  neon: '💡 Neon (linha brilhante)',
};

export interface Theme {
  snakeStyle: SnakeStyle;
  /** Cor da cabeça/frente do corpo e da cauda (gradiente). */
  snakeColor: string;
  snakeColor2: string;
  appleColor: string;
  /** Casas do tabuleiro (xadrez) e moldura. */
  boardColor1: string;
  boardColor2: string;
  frameColor1: string;
  frameColor2: string;
  /** Fundo da tela (gradiente diagonal). */
  bgColor1: string;
  bgColor2: string;
  /** Texto do topo (aceita emoji). */
  title: string;
}

export const DEFAULT_THEME: Theme = {
  snakeStyle: 'smooth',
  snakeColor: '#7dffb2',
  snakeColor2: '#1fb5a8',
  appleColor: '#ff2d55',
  boardColor1: '#1d1450',
  boardColor2: '#241a5e',
  frameColor1: '#ff4fd8',
  frameColor2: '#4fe3ff',
  bgColor1: '#2a0f55',
  bgColor2: '#07122e',
  title: '🐍 COBRINHA DA LIVE',
};

export const THEME_PRESETS: Record<string, { label: string; theme: Partial<Theme> }> = {
  neon: { label: 'Neon (padrão)', theme: DEFAULT_THEME },
  classico: {
    label: 'Clássico verde',
    theme: {
      snakeStyle: 'blocks', snakeColor: '#4cd964', snakeColor2: '#1f7a35', appleColor: '#ff3b30',
      boardColor1: '#a8d08d', boardColor2: '#9bc682', frameColor1: '#3b5d2a', frameColor2: '#6b8f4e',
      bgColor1: '#1e3a1e', bgColor2: '#0c1f0c',
    },
  },
  oceano: {
    label: 'Oceano',
    theme: {
      snakeStyle: 'smooth', snakeColor: '#4fe3ff', snakeColor2: '#2d5bff', appleColor: '#ffb703',
      boardColor1: '#0b2a4a', boardColor2: '#0e3560', frameColor1: '#4fe3ff', frameColor2: '#2d5bff',
      bgColor1: '#03213f', bgColor2: '#010a1c',
    },
  },
  fogo: {
    label: 'Fogo',
    theme: {
      snakeStyle: 'dots', snakeColor: '#ffd23f', snakeColor2: '#ff3d00', appleColor: '#7dffb2',
      boardColor1: '#2b0d0d', boardColor2: '#380f0f', frameColor1: '#ff9f1c', frameColor2: '#ff3d00',
      bgColor1: '#3a0a0a', bgColor2: '#120303',
    },
  },
  chiclete: {
    label: 'Rosa chiclete',
    theme: {
      snakeStyle: 'smooth', snakeColor: '#ff8fe0', snakeColor2: '#b14dff', appleColor: '#4fe3ff',
      boardColor1: '#3d1a5c', boardColor2: '#4a2070', frameColor1: '#ff8fe0', frameColor2: '#b14dff',
      bgColor1: '#5a1a6e', bgColor2: '#1a0a3a',
    },
  },
  matrix: {
    label: 'Matrix (neon)',
    theme: {
      snakeStyle: 'neon', snakeColor: '#39ff14', snakeColor2: '#00b36b', appleColor: '#ff2d55',
      boardColor1: '#04100a', boardColor2: '#06170e', frameColor1: '#39ff14', frameColor2: '#00b36b',
      bgColor1: '#02120a', bgColor2: '#000000',
    },
  },
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const STYLES: SnakeStyle[] = ['smooth', 'blocks', 'dots', 'neon'];

function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback;
}

export function sanitizeTheme(input: unknown): Theme {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_THEME;
  const title = typeof o.title === 'string' ? o.title.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 30) : d.title;
  return {
    snakeStyle: STYLES.includes(o.snakeStyle as SnakeStyle) ? (o.snakeStyle as SnakeStyle) : d.snakeStyle,
    snakeColor: color(o.snakeColor, d.snakeColor),
    snakeColor2: color(o.snakeColor2, d.snakeColor2),
    appleColor: color(o.appleColor, d.appleColor),
    boardColor1: color(o.boardColor1, d.boardColor1),
    boardColor2: color(o.boardColor2, d.boardColor2),
    frameColor1: color(o.frameColor1, d.frameColor1),
    frameColor2: color(o.frameColor2, d.frameColor2),
    bgColor1: color(o.bgColor1, d.bgColor1),
    bgColor2: color(o.bgColor2, d.bgColor2),
    title,
  };
}
