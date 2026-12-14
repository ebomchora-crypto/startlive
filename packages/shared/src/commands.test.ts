import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands';
import { SpamGuard } from './spam';

describe('parseCommand', () => {
  it.each([
    ['cima', 'up'],
    ['CIMA', 'up'],
    ['Baixo', 'down'],
    ['esquerda', 'left'],
    ['ESQUERDA!!', 'left'],
    ['direita', 'right'],
    ['w', 'up'],
    ['A', 'left'],
    ['s', 'down'],
    ['d', 'right'],
    ['↑', 'up'],
    ['↓', 'down'],
    ['←', 'left'],
    ['→', 'right'],
    ['⬆️', 'up'],
    ['➡️', 'right'],
    ['cima cima cima', 'up'],
    ['↑↑↑', 'up'],
  ])('%s → %s', (text, dir) => {
    expect(parseCommand(text)).toBe(dir);
  });

  it('aceita acentos e variações de caixa', () => {
    expect(parseCommand('  CÍMA ')).toBe('up');
    expect(parseCommand('Esquérda')).toBe('left');
    expect(parseCommand('DIREITÁ')).toBe('right');
  });

  it.each(['oi', 'vai pra cima', 'cima baixo', 'a b', '', '   ', 'wasd', 'adeus', 'direitaa'])(
    'ignora "%s"',
    (text) => {
      expect(parseCommand(text)).toBeNull();
    },
  );
});

describe('SpamGuard', () => {
  it('limita comandos por usuário por segundo', () => {
    let t = 1000;
    const g = new SpamGuard({ maxPerSecond: 2, repeatWindowMs: 0, now: () => t });
    expect(g.allow('ana', 'cima')).toBe(true);
    expect(g.allow('ana', 'baixo')).toBe(true);
    expect(g.allow('ana', 'esquerda')).toBe(false);
    expect(g.allow('bia', 'cima')).toBe(true); // outro usuário não é afetado
    t += 1001;
    expect(g.allow('ana', 'direita')).toBe(true);
  });

  it('ignora comentário repetido em rajada do mesmo usuário', () => {
    let t = 0;
    const g = new SpamGuard({ maxPerSecond: 10, repeatWindowMs: 800, now: () => t });
    expect(g.allow('ana', 'cima')).toBe(true);
    t += 100;
    expect(g.allow('ana', 'CIMA')).toBe(false);
    t += 100;
    expect(g.allow('ana', 'cima')).toBe(false);
    t += 1200;
    expect(g.allow('ana', 'cima')).toBe(true);
  });
});
