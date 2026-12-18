import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { DEFAULT_SETTINGS, type ClientMessage, type RawLiveEvent, type ServerMessage } from '@startlive/shared';
import { deriveOverlayToken } from './auth';
import { createPipeline } from './pipeline';
import { startServer, type RunningServer } from './server';
import { nextBackoff, normalizeUsername, type LiveSource, type LiveSourceHandlers } from './tiktok/connector';

const ADMIN = 'token-de-admin-para-testes-123456';

describe('pipeline', () => {
  const make = () => createPipeline(() => DEFAULT_SETTINGS);

  it('classifica comandos e ignora comentários repetidos em rajada', () => {
    const p = make();
    const ev = p.process({ type: 'comment', user: '@Ana', text: 'CIMA' });
    expect(ev).toMatchObject({ type: 'comment', user: 'Ana', command: 'up' });
    expect(p.process({ type: 'comment', user: 'Ana', text: 'cima' })).toBeNull();
  });

  it('limita comandos por usuário por segundo', () => {
    const p = make();
    const results = ['cima', 'baixo', 'esquerda', 'direita'].map((text) =>
      p.process({ type: 'comment', user: 'spammer', text }),
    );
    expect(results.filter(Boolean).length).toBe(2);
  });

  it('classifica presentes pela tabela de efeitos', () => {
    const p = make();
    const g = (giftName: string, coins: number) => p.process({ type: 'gift', user: 'a', giftName, coins, count: 1 });
    const fx = (apples: number, bombs: number, end = false) => ({ effect: { apples, bombs, end } });
    expect(g('Rose', 1)).toMatchObject({ giftId: 'rose', ...fx(1, 0) });
    expect(g('Finger Heart', 5)).toMatchObject({ giftId: 'coconut-juice', ...fx(5, 0) });
    expect(g('Rosa', 10)).toMatchObject({ giftId: 'rosa', ...fx(10, 0) });
    expect(g('Perfume', 20)).toMatchObject({ giftId: 'perfume', ...fx(20, 0) });
    expect(g('Doughnut', 30)).toMatchObject({ giftId: 'doughnut', ...fx(40, 0) });
    expect(g('Hat and Mustache', 99)).toMatchObject({ giftId: 'hat-mustache', ...fx(0, 10) });
    expect(g('Coconut Tree', 199)).toMatchObject({ giftId: 'coconut-tree', ...fx(0, 25) });
    expect(g('Satellite Dish', 300)).toMatchObject({ giftId: 'satellite-dish', ...fx(0, 50) });
    expect(g('Snowy Seal', 500)).toMatchObject({ giftId: 'snowy-seal', ...fx(50, 50) });
    expect(g('Galaxy', 1000)).toMatchObject({ giftId: 'galaxy', ...fx(100, 25) });
    expect(g('Lion', 29999)).toMatchObject({ giftId: 'lion', ...fx(0, 0, true) });
    // qualquer presente cai na faixa pelo valor: 1088 moedas = faixa da Galáxia
    expect(g('Fireworks', 1088)).toMatchObject({ giftName: 'Fireworks', giftId: 'galaxy', ...fx(100, 25) });
    // sem moedas e nome desconhecido: 1 maçã
    expect(g('Algo Novo', 0)).toMatchObject({ giftId: null, ...fx(1, 0) });
  });

  it('só conta o primeiro follow de cada usuário', () => {
    const p = make();
    expect(p.process({ type: 'follow', user: 'zeca' })).not.toBeNull();
    expect(p.process({ type: 'follow', user: 'ZECA' })).toBeNull();
  });
});

describe('connector helpers', () => {
  it('normaliza @ e links', () => {
    expect(normalizeUsername('@meu.canal')).toBe('meu.canal');
    expect(normalizeUsername('https://www.tiktok.com/@meu.canal/live')).toBe('meu.canal');
    expect(normalizeUsername('  canal_x  ')).toBe('canal_x');
  });

  it('espera progressiva cresce e respeita o máximo', () => {
    const r = () => 0.5; // sem variação (fator 1.0)
    expect(nextBackoff(0, 3000, 60000, r)).toBe(3000);
    expect(nextBackoff(1, 3000, 60000, r)).toBe(6000);
    expect(nextBackoff(2, 3000, 60000, r)).toBe(12000);
    expect(nextBackoff(10, 3000, 60000, r)).toBe(60000);
  });
});

describe('servidor WebSocket', () => {
  let server: RunningServer | null = null;
  afterEach(async () => {
    await server?.close();
    server = null;
  });

  function fakeSource() {
    const calls: string[] = [];
    let handlers!: LiveSourceHandlers;
    const create = (h: LiveSourceHandlers): LiveSource => {
      handlers = h;
      return {
        start: (u) => {
          calls.push(`start:${u}`);
          h.onStatus({ state: 'live', username: u });
        },
        stop: () => {
          calls.push('stop');
          h.onStatus({ state: 'disconnected', username: null });
        },
      };
    };
    return { create, calls, emit: (e: RawLiveEvent) => handlers.onEvent(e) };
  }

  function open(port: number, role: string, token: string) {
    return new Promise<{ ws: WebSocket; msgs: ServerMessage[] }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=${role}&token=${encodeURIComponent(token)}`);
      const msgs: ServerMessage[] = [];
      ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
      ws.once('open', () => resolve({ ws, msgs }));
      ws.once('error', reject);
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    });
  }
  const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

  it('rejeita token inválido e aceita o token derivado da overlay', async () => {
    const src = fakeSource();
    server = await startServer({ port: 0, adminToken: ADMIN, initialSettings: DEFAULT_SETTINGS, createSource: src.create });
    await expect(open(server.port, 'admin', 'errado')).rejects.toThrow('401');
    await expect(open(server.port, 'overlay', ADMIN)).rejects.toThrow('401'); // overlay não aceita o token do admin
    const overlay = await open(server.port, 'overlay', deriveOverlayToken(ADMIN));
    await wait();
    expect(overlay.msgs[0]).toMatchObject({ type: 'hello', role: 'overlay' });
    expect((overlay.msgs[0] as any).overlayToken).toBeUndefined();
    overlay.ws.close();
  });

  it('simulador → overlay: comando chega, comentário comum só chega ao admin', async () => {
    const src = fakeSource();
    server = await startServer({ port: 0, adminToken: ADMIN, initialSettings: DEFAULT_SETTINGS, createSource: src.create });
    const admin = await open(server.port, 'admin', ADMIN);
    const overlay = await open(server.port, 'overlay', deriveOverlayToken(ADMIN));
    const send = (m: ClientMessage) => admin.ws.send(JSON.stringify(m));

    send({ type: 'simulate', event: { type: 'comment', user: 'ana', text: 'cima' } });
    send({ type: 'simulate', event: { type: 'comment', user: 'bia', text: 'bom jogo!' } });
    send({ type: 'simulate', event: { type: 'gift', user: 'caio', giftName: 'Rose', coins: 1, count: 1 } });
    await wait();

    const overlayEvents = overlay.msgs.filter((m) => m.type === 'event').map((m: any) => m.event);
    expect(overlayEvents).toHaveLength(2);
    expect(overlayEvents[0]).toMatchObject({ type: 'comment', command: 'up' });
    expect(overlayEvents[1]).toMatchObject({ type: 'gift', giftId: 'rose' });
    const adminEvents = admin.msgs.filter((m) => m.type === 'event');
    expect(adminEvents).toHaveLength(3);
    admin.ws.close();
    overlay.ws.close();
  });

  it('admin manda reiniciar: a overlay recebe o controle reset', async () => {
    const src = fakeSource();
    server = await startServer({ port: 0, adminToken: ADMIN, initialSettings: DEFAULT_SETTINGS, createSource: src.create });
    const admin = await open(server.port, 'admin', ADMIN);
    const overlay = await open(server.port, 'overlay', deriveOverlayToken(ADMIN));
    admin.ws.send(JSON.stringify({ type: 'reset' } satisfies ClientMessage));
    await wait();
    expect(overlay.msgs.some((m: any) => m.type === 'control' && m.action === 'reset')).toBe(true);
    // overlay não pode mandar reset
    overlay.ws.send(JSON.stringify({ type: 'reset' }));
    await wait();
    expect(admin.msgs.filter((m: any) => m.type === 'control')).toHaveLength(1);
    admin.ws.close();
    overlay.ws.close();
  });

  it('overlay não consegue controlar o worker; admin conecta/desconecta e muda configurações', async () => {
    const src = fakeSource();
    let saved: any = null;
    server = await startServer({
      port: 0,
      adminToken: ADMIN,
      initialSettings: DEFAULT_SETTINGS,
      createSource: src.create,
      saveSettings: (s) => (saved = s),
    });
    const admin = await open(server.port, 'admin', ADMIN);
    const overlay = await open(server.port, 'overlay', deriveOverlayToken(ADMIN));

    overlay.ws.send(JSON.stringify({ type: 'connect', username: 'hacker' }));
    await wait();
    expect(src.calls).toEqual([]);

    admin.ws.send(JSON.stringify({ type: 'connect', username: 'meucanal' }));
    admin.ws.send(JSON.stringify({ type: 'settings', settings: { ...DEFAULT_SETTINGS, speed: 9999, voteWindowMs: 2000 } }));
    await wait();
    expect(src.calls).toEqual(['start:meucanal']);
    expect(saved).toMatchObject({ speed: 14, voteWindowMs: 2000 }); // valores são sanitizados
    expect(overlay.msgs.some((m) => m.type === 'status' && m.status.state === 'live')).toBe(true);
    expect(overlay.msgs.some((m) => m.type === 'settings' && m.settings.voteWindowMs === 2000)).toBe(true);

    admin.ws.send(JSON.stringify({ type: 'disconnect' }));
    await wait();
    expect(src.calls).toEqual(['start:meucanal', 'stop']);
    admin.ws.close();
    overlay.ws.close();
  });
});

describe('mensagens de erro do conector', () => {
  it('traduz erros comuns e mantém só a primeira linha dos desconhecidos', async () => {
    const { describeError } = await import('./tiktok/connector');
    expect(describeError({ name: 'UserOfflineError', message: 'x' })).toMatch(/não está ao vivo/);
    expect(describeError(new Error('[fetchRoomIdRoute] Failed to retrieve Room ID from all sources.\n 1. ...'))).toMatch(/Não achei a live/);
    expect(describeError(new Error('algo estranho\nsegunda linha'))).toBe('algo estranho');
  });
});
