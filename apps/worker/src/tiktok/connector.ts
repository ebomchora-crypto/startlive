/**
 * ÚNICO arquivo que conhece a biblioteca não-oficial `tiktok-live-connector`.
 * Se o TikTok mudar algo e a biblioteca quebrar, o conserto fica isolado aqui:
 * o resto do worker só enxerga a interface `LiveSource`.
 *
 * Só usa o @ do canal (sem login, sem cookies, sem senha). Guarda apenas o nome
 * de usuário exibido dos espectadores, e só em memória.
 */
import { ControlEvent, TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';
import type { RawLiveEvent, StatusInfo } from '@startlive/shared';

export interface LiveSource {
  start(username: string): void;
  stop(): void;
}

export interface LiveSourceHandlers {
  onStatus(status: StatusInfo): void;
  onEvent(event: RawLiveEvent): void;
}

export interface ConnectorOptions {
  /** Chave opcional da Euler Stream (aumenta limites). Nunca é obrigatória. */
  eulerApiKey?: string;
  /** Espera inicial/máxima da reconexão, em ms. */
  backoffInitialMs?: number;
  backoffMaxMs?: number;
}

/** Espera progressiva: 3s, 6s, 12s ... até o máximo, com pequena variação. */
export function nextBackoff(attempt: number, initialMs: number, maxMs: number, rand = Math.random): number {
  const base = Math.min(maxMs, initialMs * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.85 + rand() * 0.3));
}

export function normalizeUsername(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '')
    .replace(/\/live.*$/i, '')
    .replace(/^@+/, '')
    .replace(/[^A-Za-z0-9_.]/g, '')
    .slice(0, 40);
}

type AnyUser = { uniqueId?: string; displayId?: string; nickname?: string } | undefined | null;

function userName(u: AnyUser): string {
  return (u?.uniqueId || u?.displayId || u?.nickname || 'anônimo').toString();
}

export class TikTokSource implements LiveSource {
  private connection: TikTokLiveConnection | null = null;
  private username: string | null = null;
  private attempt = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private countdownTimer: NodeJS.Timeout | null = null;
  /** Incrementa a cada start/stop para descartar callbacks de conexões antigas. */
  private generation = 0;
  private readonly initialMs: number;
  private readonly maxMs: number;

  constructor(
    private handlers: LiveSourceHandlers,
    private opts: ConnectorOptions = {},
  ) {
    this.initialMs = opts.backoffInitialMs ?? 3000;
    this.maxMs = opts.backoffMaxMs ?? 60_000;
  }

  start(rawUsername: string): void {
    const username = normalizeUsername(rawUsername);
    if (!username) {
      this.handlers.onStatus({ state: 'error', username: null, message: 'Informe o @ do TikTok.' });
      return;
    }
    this.teardown();
    this.generation++;
    this.username = username;
    this.attempt = 0;
    void this.connect(this.generation);
  }

  stop(): void {
    this.teardown();
    this.generation++;
    this.username = null;
    this.handlers.onStatus({ state: 'disconnected', username: null });
  }

  /* ---------------------------------------------------------------- */

  private teardown(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.retryTimer = this.countdownTimer = null;
    const conn = this.connection;
    this.connection = null;
    if (conn) {
      conn.removeAllListeners();
      conn.disconnect().catch(() => undefined);
    }
  }

  private async connect(gen: number): Promise<void> {
    const username = this.username;
    if (!username) return;
    this.handlers.onStatus({
      state: 'connecting',
      username,
      message: this.attempt > 0 ? `Reconectando (tentativa ${this.attempt + 1})…` : 'Conectando…',
    });

    const conn = new TikTokLiveConnection(username, {
      ...(this.opts.eulerApiKey ? { apiKey: this.opts.eulerApiKey } : {}),
      processInitialData: false, // ignora o histórico de chat anterior à conexão
      enableExtendedGiftInfo: false,
    });
    this.connection = conn;
    this.bindEvents(conn, gen);

    try {
      await conn.connect();
      if (gen !== this.generation) return;
      this.attempt = 0;
      this.handlers.onStatus({ state: 'live', username, message: 'Conectado à live.' });
    } catch (err) {
      if (gen !== this.generation) return;
      this.scheduleRetry(gen, describeError(err));
    }
  }

  private bindEvents(conn: TikTokLiveConnection, gen: number): void {
    const alive = () => gen === this.generation;
    const emit = (e: RawLiveEvent): void => {
      if (alive()) this.handlers.onEvent(e);
    };

    conn.on(WebcastEvent.CHAT, (d: any) => {
      emit({ type: 'comment', user: userName(d.user), text: String(d.content ?? d.comment ?? '') });
    });

    conn.on(WebcastEvent.GIFT, (d: any) => {
      const gift = d.gift ?? d.giftDetails ?? {};
      // Presentes em sequência (combo) chegam várias vezes; só contamos quando a sequência termina.
      const streakable = gift.type === 1 || gift.combo === true;
      if (streakable && !d.repeatEnd) return;
      emit({
        type: 'gift',
        user: userName(d.user),
        giftName: String(gift.name ?? gift.giftName ?? `Presente ${d.giftId ?? ''}`).trim(),
        coins: Number(gift.diamondCount ?? 0),
        count: Number(d.repeatCount ?? d.comboCount ?? 1) || 1,
      });
    });

    conn.on(WebcastEvent.LIKE, (d: any) => {
      emit({ type: 'like', user: userName(d.user), count: Number(d.count ?? d.likeCount ?? 1) || 1 });
    });

    conn.on(WebcastEvent.FOLLOW, (d: any) => emit({ type: 'follow', user: userName(d.user) }));
    conn.on(WebcastEvent.SHARE, (d: any) => emit({ type: 'share', user: userName(d.user) }));

    conn.on(WebcastEvent.STREAM_END, () => {
      if (!alive()) return;
      this.dropAndRetry(gen, 'A live foi encerrada.');
    });

    conn.on(ControlEvent.DISCONNECTED, () => {
      if (!alive() || this.connection !== conn) return;
      this.dropAndRetry(gen, 'Conexão com a live caiu.');
    });

    conn.on(ControlEvent.ERROR, (err: unknown) => {
      // Erros isolados de decodificação não derrubam a conexão; só registramos.
      console.warn('[tiktok] erro:', describeError(err));
    });
  }

  private dropAndRetry(gen: number, reason: string): void {
    const conn = this.connection;
    this.connection = null;
    if (conn) {
      conn.removeAllListeners();
      conn.disconnect().catch(() => undefined);
    }
    this.scheduleRetry(gen, reason);
  }

  private scheduleRetry(gen: number, reason: string): void {
    if (gen !== this.generation || !this.username) return;
    const conn = this.connection;
    this.connection = null;
    if (conn) {
      conn.removeAllListeners();
      conn.disconnect().catch(() => undefined);
    }

    const waitMs = nextBackoff(this.attempt, this.initialMs, this.maxMs);
    this.attempt++;
    const until = Date.now() + waitMs;
    const publish = () => {
      if (gen !== this.generation) return;
      const sec = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      this.handlers.onStatus({
        state: 'error',
        username: this.username,
        message: reason,
        retryInSec: sec,
      });
    };
    publish();
    this.countdownTimer = setInterval(publish, 1000);
    this.retryTimer = setTimeout(() => {
      if (this.countdownTimer) clearInterval(this.countdownTimer);
      this.countdownTimer = null;
      if (gen === this.generation) void this.connect(gen);
    }, waitMs);
  }
}

export function describeError(err: unknown): string {
  const e = err as { name?: string; message?: string; exception?: { message?: string } } | undefined;
  const name = e?.name ?? '';
  const full = String(e?.message ?? e?.exception?.message ?? err ?? '');
  if (/UserOffline/i.test(name) || /offline|not live|isn'?t (live|online)|not online/i.test(full)) {
    return 'Essa conta não está ao vivo agora. Inicie a live no TikTok que eu conecto sozinho.';
  }
  if (/fetch|ENOTFOUND|ECONN|ETIMEDOUT|network/i.test(full) && !/Room ID/i.test(full)) {
    return 'Falha de rede ao falar com o TikTok. Tentando de novo.';
  }
  if (/RateLimit/i.test(name) || /rate.?limit|429/i.test(full)) {
    return 'Limite do servidor de assinatura atingido (Euler Stream). Aguardando para tentar de novo.';
  }
  if (/Room ID|SIGI_STATE|blocked by TikTok/i.test(full)) {
    return 'Não achei a live desse @. Confira se o @ está certo (sem espaços) e se a live já começou. Tentando de novo.';
  }
  // Primeira linha apenas: mensagens da biblioteca podem ser longas e multilinha.
  return (full.split('\n')[0] ?? '').slice(0, 160) || 'Erro desconhecido na conexão.';
}
