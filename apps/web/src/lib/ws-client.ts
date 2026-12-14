import type { ClientMessage, Role, ServerMessage } from '@startlive/shared';

export interface WorkerClientOptions {
  /** URL base do worker: ws://host:8787 ou https://meu-worker.up.railway.app */
  url: string;
  role: Role;
  token: string;
  onMessage: (msg: ServerMessage) => void;
  onOpen?: () => void;
  /** `everOpened` = false indica falha ao abrir (URL ou token errados). */
  onClose?: (info: { everOpened: boolean }) => void;
}

/** Converte http(s):// em ws(s):// e monta a URL do socket. */
export function buildWsUrl(base: string, role: Role, token: string): string {
  let u = base.trim().replace(/\/+$/, '');
  if (/^https:\/\//i.test(u)) u = u.replace(/^https/i, 'wss');
  else if (/^http:\/\//i.test(u)) u = u.replace(/^http/i, 'ws');
  else if (!/^wss?:\/\//i.test(u)) u = `ws://${u}`;
  return `${u}/ws?role=${role}&token=${encodeURIComponent(token)}`;
}

/** WebSocket com reconexão automática (espera progressiva de 1s a 10s). */
export class WorkerClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private everOpened = false;

  constructor(private opts: WorkerClientOptions) {}

  connect(): void {
    this.closed = false;
    this.open();
  }

  private open(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(buildWsUrl(this.opts.url, this.opts.role, this.opts.token));
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.everOpened = true;
      this.opts.onOpen?.();
    };
    ws.onmessage = (ev) => {
      try {
        this.opts.onMessage(JSON.parse(String(ev.data)) as ServerMessage);
      } catch {
        /* mensagem inválida: ignora */
      }
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.opts.onClose?.({ everOpened: this.everOpened });
      this.everOpened = false;
      if (!this.closed) this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    const wait = Math.min(10_000, 1000 * 2 ** Math.min(this.attempt, 4));
    this.attempt++;
    this.timer = setTimeout(() => this.open(), wait);
  }

  send(msg: ClientMessage): boolean {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
  }
}
