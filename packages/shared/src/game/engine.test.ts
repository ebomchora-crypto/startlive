import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type GameSettings } from '../config';
import { GAME_OVER_DELAY_MS, SnakeEngine } from './engine';

/** rng determinístico simples */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Passos que a cabeça (x=3) dá até a última coluna (x=10) do tabuleiro pequeno. */
const TO_WALL = 7;

function make(over: Partial<GameSettings> = {}) {
  const settings: GameSettings = {
    ...DEFAULT_SETTINGS,
    board: 'small', // 11 x 13
    speed: 10, // 1 passo = 100ms
    voteWindowMs: 300,
    ...over,
  };
  const e = new SnakeEngine({ settings, rng: seeded(), readyMs: 0 });
  e.apples = []; // controla as maçãs manualmente
  return e;
}

describe('votação de comandos', () => {
  it('a direção mais votada vence no próximo passo', () => {
    const e = make();
    e.vote('ana', 'up');
    e.vote('bia', 'up');
    e.vote('caio', 'down');
    e.advance(300); // fecha a janela de 300ms
    expect(e.dir).toBe('up');
  });

  it('cada usuário vale um voto por rodada (troll não controla sozinho)', () => {
    const e = make();
    for (let i = 0; i < 50; i++) e.vote('troll', 'down');
    e.vote('ana', 'up');
    e.vote('bia', 'up');
    expect(e.voteCounts()).toEqual({ up: 2, down: 1, left: 0, right: 0 });
    e.advance(300);
    expect(e.dir).toBe('up');
  });

  it('o último voto do mesmo usuário substitui o anterior', () => {
    const e = make();
    e.vote('ana', 'up');
    e.vote('ana', 'down');
    expect(e.voteCounts()).toEqual({ up: 0, down: 1, left: 0, right: 0 });
  });

  it('empate é resolvido por quem completou a contagem primeiro', () => {
    const e = make();
    e.vote('a1', 'up');
    e.vote('b1', 'down');
    e.vote('a2', 'up'); // up chega a 2 antes de down
    e.vote('b2', 'down');
    e.advance(300);
    expect(e.dir).toBe('up');
  });

  it('sem votos a cobra segue reta', () => {
    const e = make();
    e.advance(200);
    expect(e.dir).toBe('right');
    expect(e.head).toEqual({ x: 5, y: 6 });
  });

  it('quem votou na direção vencedora entra no ranking', () => {
    const e = make();
    e.vote('ana', 'up');
    e.vote('bia', 'up');
    e.vote('caio', 'down');
    e.advance(300);
    const board = e.leaderboard();
    expect(board.map((b) => b.user).sort()).toEqual(['ana', 'bia']);
    expect(board.find((b) => b.user === 'caio')).toBeUndefined();
  });
});

describe('inversão de direção', () => {
  it('nunca inverte 180° de uma vez', () => {
    const e = make();
    e.vote('ana', 'left'); // indo para a direita
    e.vote('bia', 'left');
    e.advance(300);
    expect(e.dir).toBe('right');
    expect(e.phase).toBe('playing');
  });

  it('permite curva de 90° e depois outra de 90°', () => {
    const e = make();
    e.vote('ana', 'up');
    e.advance(300);
    expect(e.dir).toBe('up');
    e.vote('ana', 'down'); // inverso do atual: ignorado
    e.advance(300);
    expect(e.dir).toBe('up');
    e.vote('ana', 'left');
    e.advance(300);
    expect(e.dir).toBe('left');
  });
});

describe('crescimento ao comer', () => {
  it('maçã normal: +1 bloco e +1 ponto', () => {
    const e = make();
    e.placeApple(4, 6); // logo à frente da cabeça (3,6)
    const before = e.size;
    e.advance(100);
    expect(e.size).toBe(before + 1);
    expect(e.score).toBe(1);
    expect(e.apples.filter((a) => a.kind === 'normal')).toHaveLength(1); // nova maçã nasce
  });

  it('maçã dourada vale 5 pontos', () => {
    const e = make();
    e.placeApple(4, 6, 'golden');
    e.advance(100);
    expect(e.score).toBe(5);
    expect(e.size).toBe(4);
  });

  it('sem comer, o tamanho não muda', () => {
    const e = make();
    e.advance(300);
    expect(e.size).toBe(3);
  });
});

describe('game over e reinício automático', () => {
  it('bater na parede encerra a rodada', () => {
    const e = make();
    e.advance(TO_WALL * 100); // cabeça chega em x=10 (última coluna)
    expect(e.phase).toBe('playing');
    e.advance(100); // próximo passo atravessa a parede
    expect(e.phase).toBe('gameover');
  });

  it('bater no próprio corpo encerra a rodada', () => {
    const e = make();
    // cobra comprida enrolada: cabeça em (5,6)
    e.snake = [
      { x: 5, y: 6 },
      { x: 4, y: 6 },
      { x: 4, y: 7 },
      { x: 5, y: 7 },
      { x: 6, y: 7 },
      { x: 6, y: 6 },
      { x: 6, y: 5 },
    ];
    e.prevSnake = e.snake.map((p) => ({ ...p }));
    e.dir = 'down'; // cabeça (5,6) → (5,7) é corpo
    e.advance(100);
    expect(e.phase).toBe('gameover');
  });

  it('guarda o recorde e mostra a pontuação final', () => {
    const e = make();
    e.placeApple(4, 6);
    e.advance(100);
    expect(e.score).toBe(1);
    e.advance(2000); // bate na parede
    expect(e.phase).toBe('gameover');
    expect(e.lastScore).toBe(1);
    expect(e.record).toBe(1);
    expect(e.drainFx().some((f) => f.type === 'gameover' && f.score === 1)).toBe(true);
  });

  it('reinicia sozinho após 5 segundos', () => {
    const e = make();
    e.advance(2000);
    expect(e.phase).toBe('gameover');
    e.advance(GAME_OVER_DELAY_MS - 100);
    expect(e.phase).toBe('gameover');
    e.advance(200);
    expect(e.phase).toBe('playing');
    expect(e.size).toBe(3);
    expect(e.score).toBe(0);
    expect(e.record).toBe(0);
    expect(e.apples.length).toBeGreaterThan(0);
    expect(e.rounds).toBe(1);
  });

  it('recorde é mantido entre rodadas', () => {
    const e = make();
    e.placeApple(4, 6);
    e.advance(100);
    e.advance(2000);
    e.advance(GAME_OVER_DELAY_MS + 100);
    expect(e.phase).toBe('playing');
    expect(e.score).toBe(0);
    expect(e.record).toBe(1);
  });

  it('votos durante o game over são ignorados', () => {
    const e = make();
    e.advance(2000);
    expect(e.vote('ana', 'up')).toBe(false);
  });
});

describe('presentes, seguidores e likes', () => {
  it('presente pequeno cresce 1 bloco', () => {
    const e = make();
    e.gift('ana', 'small');
    e.advance(100);
    expect(e.size).toBe(4);
  });

  it('presente pequeno não cresce com efeitos desligados, mas pontua no ranking', () => {
    const e = make({ giftEffects: false });
    e.gift('ana', 'small');
    e.advance(100);
    expect(e.size).toBe(3);
    expect(e.leaderboard()[0]).toEqual({ user: 'ana', points: 5 });
  });

  it('presente grande: turbo acelera por 10s', () => {
    const e = make({ bigGiftEffect: 'speed' });
    const normal = e.stepMs;
    e.gift('ana', 'big');
    expect(e.stepMs).toBeLessThan(normal);
    e.speedLeft = 50;
    e.advance(100);
    expect(e.stepMs).toBe(normal);
  });

  it('presente grande: escudo salva de uma batida e vira a cobra', () => {
    const e = make({ bigGiftEffect: 'shield' });
    e.gift('ana', 'big');
    e.advance((TO_WALL + 1) * 100); // chega na parede com escudo
    expect(e.phase).toBe('playing');
    expect(e.shieldLeft).toBe(0);
    expect(['up', 'down']).toContain(e.dir);
    e.advance(2000);
    expect(e.phase).toBe('gameover'); // sem escudo, morre depois
  });

  it('presente grande: chuva de maçãs', () => {
    const e = make({ bigGiftEffect: 'apples' });
    e.gift('ana', 'big');
    expect(e.apples.length).toBe(6);
  });

  it('seguidor dá vida extra (máx. 3) e a vida salva de uma batida', () => {
    const e = make();
    for (let i = 0; i < 5; i++) e.follow(`u${i}`);
    expect(e.lives).toBe(3);
    e.advance((TO_WALL + 1) * 100);
    expect(e.phase).toBe('playing');
    expect(e.lives).toBe(2);
  });

  it('a cada 100 likes nasce uma maçã dourada', () => {
    const e = make();
    e.likes(60);
    expect(e.apples.some((a) => a.kind === 'golden')).toBe(false);
    e.likes(40);
    expect(e.apples.filter((a) => a.kind === 'golden')).toHaveLength(1);
    e.likes(250);
    expect(e.apples.filter((a) => a.kind === 'golden')).toHaveLength(3);
  });

  it('ranking soma comandos vencedores e presentes e limita ao top 5', () => {
    const e = make();
    for (let i = 0; i < 7; i++) e.gift(`u${i}`, 'small');
    e.gift('rei', 'big');
    const board = e.leaderboard();
    expect(board).toHaveLength(5);
    expect(board[0]!.user).toBe('rei');
  });
});

describe('contagem inicial (Prepare-se)', () => {
  it('a cobra fica parada durante a contagem, mas os votos já valem', () => {
    const settings: GameSettings = { ...DEFAULT_SETTINGS, board: 'small', speed: 10, voteWindowMs: 300 };
    const e = new SnakeEngine({ settings, rng: seeded() }); // contagem padrão de 3s
    const start = { ...e.head };
    expect(e.readyLeft).toBe(3000);
    e.vote('ana', 'up');
    e.advance(2900);
    expect(e.head).toEqual(start);
    expect(e.voteCounts().up).toBe(1);
    e.advance(100 + 300); // fim da contagem + janela de votação
    expect(e.dir).toBe('up');
  });

  it('cada rodada nova também começa com a contagem', () => {
    const settings: GameSettings = { ...DEFAULT_SETTINGS, board: 'small', speed: 10, voteWindowMs: 300 };
    const e = new SnakeEngine({ settings, rng: seeded(), readyMs: 1000 });
    e.advance(1000);
    e.advance(2000); // bate na parede
    expect(e.phase).toBe('gameover');
    e.advance(GAME_OVER_DELAY_MS);
    expect(e.phase).toBe('playing');
    expect(e.readyLeft).toBe(1000);
  });
});

describe('configurações em tempo real', () => {
  it('trocar o tamanho do tabuleiro reinicia a rodada com as novas dimensões', () => {
    const e = make();
    e.applySettings({ ...e.settings, board: 'large' });
    expect(e.cols).toBe(17);
    expect(e.rows).toBe(21);
    expect(e.size).toBe(3);
  });
});
