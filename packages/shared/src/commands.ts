import type { Direction } from './types';

const WORDS: Record<string, Direction> = {
  cima: 'up',
  baixo: 'down',
  esquerda: 'left',
  direita: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};

const ARROWS: Record<string, Direction> = {
  '↑': 'up',
  '↓': 'down',
  '←': 'left',
  '→': 'right',
  '⬆': 'up',
  '⬇': 'down',
  '⬅': 'left',
  '➡': 'right',
  '🔼': 'up',
  '🔽': 'down',
};

/** Remove acentos, passa para minúsculas e tira variation selectors / pontuação nas pontas. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[︎️​-‍]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Converte um comentário em direção. Aceita: cima/baixo/esquerda/direita (sem
 * diferenciar maiúsculas/acentos), setas ↑↓←→ (e emojis ⬆⬇⬅➡) e as letras w/a/s/d.
 * O comentário inteiro precisa ser o comando (repetições como "cima cima!!" valem como um só);
 * frases como "vai pra cima" não contam, para não gerar votos acidentais.
 */
export function parseCommand(text: string): Direction | null {
  const norm = normalizeText(text);
  if (!norm) return null;

  // Separa setas coladas (↑↑↑) em tokens individuais e remove pontuação.
  const tokens = norm
    .replace(/[↑↓←→⬆⬇⬅➡🔼🔽]/g, ' $& ')
    .split(/[\s,.;:!?/\\|"'()\[\]{}+*_-]+/)
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 5) return null;

  let found: Direction | null = null;
  for (const token of tokens) {
    const dir = WORDS[token] ?? ARROWS[token] ?? null;
    if (!dir) return null;
    if (found && found !== dir) return null; // "cima baixo" é ambíguo
    found = dir;
  }
  return found;
}
