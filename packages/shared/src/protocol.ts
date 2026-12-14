import type { GameSettings } from './config';
import type { GiftEffect } from './gifts';
import type { Direction } from './types';

export type ConnectionState = 'disconnected' | 'connecting' | 'live' | 'error';

export interface StatusInfo {
  state: ConnectionState;
  username: string | null;
  message?: string;
  /** Segundos até a próxima tentativa de reconexão (quando houver). */
  retryInSec?: number;
}

/** Evento bruto, como sai do TikTok ou do simulador. */
export type RawLiveEvent =
  | { type: 'comment'; user: string; text: string }
  | { type: 'gift'; user: string; giftName: string; coins: number; count: number }
  | { type: 'follow'; user: string }
  | { type: 'like'; user: string; count: number }
  | { type: 'share'; user: string };

/** Evento já filtrado/classificado pelo worker. */
export type LiveEvent =
  | { type: 'comment'; user: string; text: string; command: Direction | null }
  | { type: 'gift'; user: string; giftName: string; coins: number; count: number; giftId: string | null; effect: GiftEffect }
  | { type: 'follow'; user: string }
  | { type: 'like'; user: string; count: number }
  | { type: 'share'; user: string };

export type Role = 'admin' | 'overlay';

export type ServerMessage =
  | {
      type: 'hello';
      role: Role;
      settings: GameSettings;
      status: StatusInfo;
      /** Só enviado ao admin: token para montar o link da overlay. */
      overlayToken?: string;
    }
  | { type: 'status'; status: StatusInfo }
  | { type: 'settings'; settings: GameSettings }
  | { type: 'event'; id: number; ts: number; event: LiveEvent }
  /** Comando do painel para a overlay (ex.: reiniciar o jogo depois da Galáxia). */
  | { type: 'control'; action: 'reset' };

export type ClientMessage =
  | { type: 'connect'; username: string }
  | { type: 'disconnect' }
  | { type: 'settings'; settings: GameSettings }
  | { type: 'simulate'; event: RawLiveEvent }
  | { type: 'reset' };

export const DEFAULT_WORKER_PORT = 8787;
