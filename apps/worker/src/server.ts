import { createServer, type IncomingMessage, type Server } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  sanitizeSettings,
  type ClientMessage,
  type GameSettings,
  type LiveEvent,
  type RawLiveEvent,
  type StatusInfo,
} from '@startlive/shared';
import { deriveOverlayToken, safeEqual } from './auth';
import { Hub, type Client } from './hub';
import { createPipeline } from './pipeline';
import type { LiveSource, LiveSourceHandlers } from './tiktok/connector';

export interface ServerOptions {
  port: number;
  adminToken: string;
  initialSettings: GameSettings;
  saveSettings?: (s: GameSettings) => void;
  /** Cria a fonte de eventos (TikTok). Injetável para testes. */
  createSource: (handlers: LiveSourceHandlers) => LiveSource;
  /** Origens permitidas (CORS/WS). Vazio = aceita qualquer origem (a proteção é o token). */
  allowedOrigins?: string[];
}

export interface RunningServer {
  http: Server;
  port: number;
  close(): Promise<void>;
}

const MAX_PAYLOAD = 64 * 1024; // cabe o layout completo da tela (editor visual)

export function startServer(opts: ServerOptions): Promise<RunningServer> {
  let settings = sanitizeSettings(opts.initialSettings);
  let status: StatusInfo = { state: 'disconnected', username: null };
  let eventId = 0;
  const overlayToken = deriveOverlayToken(opts.adminToken);
  const hub = new Hub();
  const pipeline = createPipeline(() => settings);

  const source = opts.createSource({
    onStatus(s) {
      status = s;
      hub.broadcast({ type: 'status', status });
    },
    onEvent(raw) {
      dispatch(raw);
    },
  });

  function dispatch(raw: RawLiveEvent): void {
    const event = pipeline.process(raw);
    if (!event) return;
    const msg = { type: 'event' as const, id: ++eventId, ts: Date.now(), event };
    // Comentários que não são comandos só interessam ao painel (log); o overlay não precisa deles.
    if (isPlainComment(event)) hub.broadcast(msg, ['admin']);
    else hub.broadcast(msg);
  }

  const http = createServer((req, res) => {
    if (req.url === '/health' || req.url === '/') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, name: 'startlive-worker', clients: hub.count() }));
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });

  http.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      return socket.destroy();
    }
    const origin = req.headers.origin;
    if (opts.allowedOrigins?.length && origin && !opts.allowedOrigins.includes(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      return socket.destroy();
    }
    const token = url.searchParams.get('token') ?? '';
    const asked = url.searchParams.get('role');
    let role: 'admin' | 'overlay' | null = null;
    if (asked === 'admin' && safeEqual(token, opts.adminToken)) role = 'admin';
    else if (asked === 'overlay' && safeEqual(token, overlayToken)) role = 'overlay';
    if (!role) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, role!));
  });

  function onConnection(ws: WebSocket, role: 'admin' | 'overlay'): void {
    const client: Client = { ws, role };
    hub.add(client);
    hub.send(client, {
      type: 'hello',
      role,
      settings,
      status,
      ...(role === 'admin' ? { overlayToken } : {}),
    });

    ws.on('message', (data: RawData) => {
      if (role !== 'admin') return; // overlay só escuta
      let msg: ClientMessage;
      try {
        msg = JSON.parse(data.toString()) as ClientMessage;
      } catch {
        return;
      }
      handleAdminMessage(msg);
    });
    ws.on('close', () => hub.remove(client));
    ws.on('error', () => hub.remove(client));
  }

  function handleAdminMessage(msg: ClientMessage): void {
    switch (msg.type) {
      case 'connect':
        pipeline.reset();
        source.start(String(msg.username ?? ''));
        break;
      case 'disconnect':
        source.stop();
        break;
      case 'settings':
        settings = sanitizeSettings(msg.settings);
        opts.saveSettings?.(settings);
        hub.broadcast({ type: 'settings', settings });
        break;
      case 'reset':
        hub.broadcast({ type: 'control', action: 'reset' });
        break;
      case 'simulate':
        if (msg.event && typeof msg.event === 'object') dispatch(msg.event);
        break;
    }
  }

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(opts.port, () => {
      const addr = http.address();
      const port = typeof addr === 'object' && addr ? addr.port : opts.port;
      resolve({
        http,
        port,
        close: () =>
          new Promise<void>((done) => {
            source.stop();
            for (const c of wss.clients) c.terminate();
            wss.close();
            http.close(() => done());
          }),
      });
    });
  });
}

function isPlainComment(e: LiveEvent): boolean {
  return e.type === 'comment' && e.command === null;
}
