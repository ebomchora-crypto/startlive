const NAMES = [
  'lucas_br', 'mari.gamer', 'joaozinho', 'bia_live', 'rafa.tt', 'ninaaa', 'duda_ok', 'pedrinho7',
  'carol.star', 'gui_games', 'thaisfofa', 'vitor.mp4', 'lari_oficial', 'dudu.zip', 'amanda_rj',
];

const CHAT = ['que jogo top!', 'bora bora', 'salve live 🔥', 'primeira vez aqui', 'ganha de novo', 'kkkkk', 'oi gente', 'aumenta o som'];

export const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
export const fakeUser = (): string => pick(NAMES);
export const fakeChat = (): string => pick(CHAT);
