import {
  classifyGift,
  parseCommand,
  SpamGuard,
  type GameSettings,
  type LiveEvent,
  type RawLiveEvent,
} from '@startlive/shared';

const MAX_NAME = 24;
const MAX_TEXT = 100;

/** Mantém só o nome exibido, sem caracteres de controle e com tamanho limitado. */
export function cleanName(name: unknown): string {
  const s = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^@+/, '');
  return (s || 'anônimo').slice(0, MAX_NAME);
}

function cleanText(text: unknown): string {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, MAX_TEXT);
}

export interface Pipeline {
  /** Converte um evento bruto num evento classificado. Retorna null se deve ser descartado. */
  process(raw: RawLiveEvent): LiveEvent | null;
  reset(): void;
}

/** Filtros e classificação: antispam, parser de comandos, tamanho do presente. */
export function createPipeline(_getSettings: () => GameSettings, guard = new SpamGuard()): Pipeline {
  const followed = new Set<string>();

  return {
    process(raw) {
      switch (raw.type) {
        case 'comment': {
          const user = cleanName(raw.user);
          const text = cleanText(raw.text);
          if (!text) return null;
          if (!guard.allow(user, text)) return null;
          return { type: 'comment', user, text, command: parseCommand(text) };
        }
        case 'gift': {
          const count = Math.max(1, Math.min(9999, Math.floor(Number(raw.count) || 1)));
          const coins = Math.max(0, Math.floor(Number(raw.coins) || 0));
          const rawName = cleanText(raw.giftName).slice(0, 40) || 'Presente';
          const match = classifyGift(rawName, coins);
          return {
            type: 'gift',
            user: cleanName(raw.user),
            giftName: match.label,
            coins,
            count,
            giftId: match.id,
            effect: match.effect,
          };
        }
        case 'follow': {
          const user = cleanName(raw.user);
          // Quem segue/desfaz/segue de novo não ganha vida infinita.
          if (followed.has(user.toLowerCase())) return null;
          followed.add(user.toLowerCase());
          if (followed.size > 20000) followed.clear();
          return { type: 'follow', user };
        }
        case 'like': {
          const count = Math.max(0, Math.min(10000, Math.floor(Number(raw.count) || 0)));
          if (count === 0) return null;
          return { type: 'like', user: cleanName(raw.user), count };
        }
        case 'share':
          return { type: 'share', user: cleanName(raw.user) };
        default:
          return null;
      }
    },
    reset() {
      guard.reset();
      followed.clear();
    },
  };
}
