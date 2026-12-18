/**
 * Efeito de um presente no jogo. Os valores são POR UNIDADE enviada (multiplicados pela quantidade do combo).
 * Um presente pode dar maçãs, bombas, as duas coisas, ou encerrar a live.
 */
export interface GiftEffect {
  apples: number;
  bombs: number;
  /** Encerra a live (a tela congela em "LIVE ENCERRADA"). */
  end: boolean;
}

export interface GiftDef {
  id: string;
  /** Nome em português exibido no painel/alertas. */
  label: string;
  /** Nomes que o TikTok usa (comparação sem acento/maiúsculas), em inglês e português. */
  names: string[];
  /** Moedas: é o valor que decide o efeito (veja classifyGift). */
  coins: number;
  /** Imagem em /public/gifts (arte oficial do presente no TikTok). */
  image: string;
  effect: GiftEffect;
}

const apples = (n: number): GiftEffect => ({ apples: n, bombs: 0, end: false });
const bombs = (n: number): GiftEffect => ({ apples: 0, bombs: n, end: false });

/**
 * Tabela de presentes → efeitos, em ordem crescente de moedas.
 * Para mudar o que cada presente faz, edite aqui (ou os números de cada linha).
 */
export const GIFTS: GiftDef[] = [
  { id: 'rose', label: 'Rosa', names: ['rose', 'rosa'], coins: 1, image: '/gifts/rose.png', effect: apples(1) },
  {
    id: 'coconut-juice',
    label: 'Bebida de coco',
    names: ['coconut juice', 'bebida de coco', 'suco de coco', 'agua de coco'],
    coins: 5,
    image: '/gifts/coconut-juice.png',
    effect: apples(5),
  },
  { id: 'rosa', label: 'Rosa (10 moedas)', names: ['rosa mais cara', 'rosa premium'], coins: 10, image: '/gifts/rosa.png', effect: apples(10) },
  { id: 'perfume', label: 'Perfume', names: ['perfume'], coins: 20, image: '/gifts/perfume.png', effect: apples(20) },
  { id: 'doughnut', label: 'Rosquinha', names: ['doughnut', 'donut', 'rosquinha'], coins: 30, image: '/gifts/doughnut.png', effect: apples(40) },
  {
    id: 'hat-mustache',
    label: 'Chapéu e Bigode',
    names: ['hat and mustache', 'hat & mustache', 'chapeu e bigode'],
    coins: 99,
    image: '/gifts/hat-mustache.png',
    effect: bombs(10),
  },
  { id: 'coconut-tree', label: 'Coqueiro', names: ['coconut tree', 'coqueiro'], coins: 199, image: '/gifts/coconut-tree.png', effect: bombs(25) },
  {
    id: 'satellite-dish',
    label: 'Antena parabólica',
    names: ['satellite dish', 'antena parabolica', 'parabolica'],
    coins: 300,
    image: '/gifts/satellite-dish.png',
    effect: bombs(50),
  },
  {
    id: 'snowy-seal',
    label: 'Foca da neve',
    names: ['snowy seal', 'snow seal', 'foca da neve'],
    coins: 500,
    image: '/gifts/snowy-seal.png',
    effect: { apples: 50, bombs: 50, end: false },
  },
  {
    id: 'galaxy',
    label: 'Galáxia',
    names: ['galaxy', 'galaxia'],
    coins: 1000,
    image: '/gifts/galaxy.png',
    effect: { apples: 100, bombs: 25, end: false },
  },
  { id: 'lion', label: 'Leão', names: ['lion', 'leao'], coins: 29999, image: '/gifts/lion.png', effect: { apples: 0, bombs: 0, end: true } },
];

/** Presente sem moedas nem nome conhecido: 1 maçã por unidade, para todo presente "fazer alguma coisa". */
export const FALLBACK_EFFECT: GiftEffect = apples(1);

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
 * Descobre o que o presente faz.
 * O VALOR em moedas manda: vale a faixa mais alta da tabela que não passa das moedas do presente
 * (ex.: 25 moedas → faixa de 20; 1088 moedas → faixa de 1000). Assim qualquer presente do TikTok,
 * com qualquer nome ou idioma, cai numa faixa. Sem moedas (0), usa o nome. Nada conhecido → 1 maçã.
 */
export function classifyGift(giftName: string, coins: number): GiftMatch {
  const n = normalizeGiftName(giftName);
  const byName = GIFTS.find((g) => g.names.some((x) => normalizeGiftName(x) === n));
  if (coins > 0) {
    let tier: GiftDef | undefined;
    for (const g of GIFTS) if (g.coins <= coins) tier = g;
    if (tier) {
      // Se o nome bate com a faixa, usa o nome bonito da tabela; senão mantém o nome que veio do TikTok.
      const sameName = byName?.id === tier.id || (n === 'rose' || n === 'rosa' ? tier.id === 'rose' || tier.id === 'rosa' : false);
      return { id: tier.id, label: sameName ? tier.label : giftName, effect: tier.effect };
    }
  }
  if (byName) return { id: byName.id, label: byName.label, effect: byName.effect };
  return { id: null, label: giftName, effect: FALLBACK_EFFECT };
}

export function describeEffect(effect: GiftEffect, count = 1): string {
  if (effect.end) return 'a live encerra';
  const k = Math.max(1, count);
  const a = effect.apples * k;
  const b = effect.bombs * k;
  const parts: string[] = [];
  if (a > 0) parts.push(`+${a} maçã${a === 1 ? '' : 's'}`);
  if (b > 0) parts.push(`+${b} bomba${b === 1 ? '' : 's'}`);
  return parts.join(' e ') || 'nenhum efeito';
}

/** Quanto do efeito vale em pontos de contribuição (ranking), com teto. */
export function giftPoints(effect: GiftEffect, count = 1, cap = 200): number {
  if (effect.end) return cap;
  return Math.min(cap, (effect.apples + effect.bombs) * Math.max(1, count));
}
