/** Efeito de um presente no jogo. `amount` é por unidade enviada (multiplicado pela quantidade do combo). */
export type GiftEffect =
  | { kind: 'apples'; amount: number }
  | { kind: 'bombs'; amount: number }
  | { kind: 'end' };

export interface GiftDef {
  id: string;
  /** Nome em português exibido no painel/alertas. */
  label: string;
  /** Nomes que o TikTok usa (comparação sem acento/maiúsculas), em inglês e português. */
  names: string[];
  /** Moedas aproximadas (só informativo no painel). */
  coins: number;
  /** Imagem em /public/gifts (arte oficial do presente no TikTok). */
  image: string;
  effect: GiftEffect;
}

/**
 * Tabela de presentes → efeitos. Para mudar o que cada presente faz, edite aqui.
 * "Rosa mais cara" foi mapeada para o presente "Rosa" de 10 moedas (a "Rose" comum custa 1).
 */
export const GIFTS: GiftDef[] = [
  { id: 'rose', label: 'Rosa', names: ['rose', 'rosa'], coins: 1, image: '/gifts/rose.png', effect: { kind: 'apples', amount: 1 } },
  {
    id: 'rosa',
    label: 'Rosa mais cara',
    // O TikTok BR usa "Rosa" (10 moedas) além da "Rose" (1 moeda): diferenciamos pelo valor, veja classifyGift.
    names: ['rosa mais cara', 'rosa premium'],
    coins: 10,
    image: '/gifts/rosa.png',
    effect: { kind: 'apples', amount: 10 },
  },
  { id: 'fireworks', label: 'Fogos de artifício', names: ['fireworks', 'fogos de artificio', 'fogos'], coins: 1088, image: '/gifts/fireworks.png', effect: { kind: 'apples', amount: 20 } },
  { id: 'perfume', label: 'Perfume', names: ['perfume'], coins: 20, image: '/gifts/perfume.png', effect: { kind: 'bombs', amount: 5 } },
  { id: 'doughnut', label: 'Rosquinha', names: ['doughnut', 'donut', 'rosquinha'], coins: 30, image: '/gifts/doughnut.png', effect: { kind: 'bombs', amount: 10 } },
  { id: 'hat-mustache', label: 'Chapéu e Bigode', names: ['hat and mustache', 'hat & mustache', 'chapeu e bigode'], coins: 99, image: '/gifts/hat-mustache.png', effect: { kind: 'bombs', amount: 30 } },
  { id: 'galaxy', label: 'Galáxia', names: ['galaxy', 'galaxia'], coins: 1000, image: '/gifts/galaxy.png', effect: { kind: 'end' } },
];

/** Presente desconhecido: 1 maçã por unidade, para todo presente "fazer alguma coisa". */
export const FALLBACK_EFFECT: GiftEffect = { kind: 'apples', amount: 1 };

export function normalizeGiftName(name: string): string {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface GiftMatch {
  id: string | null;
  label: string;
  effect: GiftEffect;
}

/**
 * Descobre qual presente é. `rosa` com 10 moedas (ou mais, até 99) = "Rosa mais cara";
 * `rose`/`rosa` com 1 moeda = Rosa comum.
 */
export function classifyGift(giftName: string, coins: number): GiftMatch {
  const n = normalizeGiftName(giftName);
  if ((n === 'rosa' || n === 'rose') && coins >= 5 && coins < 100) {
    const g = GIFTS.find((x) => x.id === 'rosa')!;
    return { id: g.id, label: g.label, effect: g.effect };
  }
  for (const g of GIFTS) {
    if (g.names.some((x) => normalizeGiftName(x) === n)) return { id: g.id, label: g.label, effect: g.effect };
  }
  return { id: null, label: giftName, effect: FALLBACK_EFFECT };
}

export function describeEffect(effect: GiftEffect, count = 1): string {
  const n = (effect.kind === 'end' ? 1 : effect.amount) * Math.max(1, count);
  if (effect.kind === 'apples') return `+${n} maçã${n === 1 ? '' : 's'}`;
  if (effect.kind === 'bombs') return `+${n} bomba${n === 1 ? '' : 's'}`;
  return 'a live encerra';
}
