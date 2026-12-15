'use client';

import { useEffect, useRef } from 'react';
import { DEFAULT_SETTINGS, sanitizeSettings, type Direction, type LiveEvent } from '@startlive/shared';
import { OverlayRenderer } from '@/game/renderer';
import { Sfx } from '@/game/sfx';
import { GameSession } from '@/game/session';
import { WorkerClient } from '@/lib/ws-client';

/**
 * Overlay para OBS / TikTok LIVE Studio.
 * URL: /overlay?ws=<url do worker>&token=<token da overlay>
 * Opcionais: &mute=1 (sem som) · &demo=1 (eventos falsos locais, sem worker) · &fps=30 (limite de quadros)
 */
export default function OverlayPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    document.body.classList.add('overlay-mode');
    const canvas = canvasRef.current;
    if (!canvas) return;

    const q = new URLSearchParams(window.location.search);
    const wsUrl = q.get('ws') ?? '';
    const token = q.get('token') ?? '';
    const mute = q.get('mute') === '1';
    // Limite de quadros por segundo (padrão 30, o mesmo da transmissão): alivia PCs fracos.
    const fps = Math.min(60, Math.max(5, Number(q.get('fps')) || 30));
    const demo = q.get('demo') === '1';

    const sfx = new Sfx();
    const session = new GameSession(DEFAULT_SETTINGS, sfx);
    if (mute) sfx.enabled = false;
    const keepMuted = () => {
      if (mute) sfx.enabled = false;
    };
    const renderer = new OverlayRenderer(canvas);

    let connected = false;
    let startedAt = performance.now();
    let warning: string | null = null;

    let client: WorkerClient | null = null;
    if (!demo) {
      if (!wsUrl || !token) {
        warning = 'Link da overlay incompleto: faltam ?ws= e &token= (copie o link no painel).';
      } else {
        client = new WorkerClient({
          url: wsUrl,
          role: 'overlay',
          token,
          onOpen: () => {
            connected = true;
          },
          onClose: () => {
            connected = false;
            startedAt = performance.now();
          },
          onMessage: (msg) => {
            if (msg.type === 'hello' || msg.type === 'settings') {
              session.applySettings(sanitizeSettings(msg.settings));
              keepMuted();
            } else if (msg.type === 'event') {
              session.handleEvent(msg.event);
            } else if (msg.type === 'control' && msg.action === 'reset') {
              session.reset();
            }
          },
        });
        client.connect();
      }
    }

    // Modo demo: eventos aleatórios locais, útil para ver o visual sem worker.
    let demoTimer: ReturnType<typeof setInterval> | null = null;
    if (demo) {
      const dirs: Direction[] = ['up', 'down', 'left', 'right'];
      const names = ['lucas_br', 'mari.gamer', 'joaozin', 'bia_live', 'rafa.tt', 'nina', 'duda_ok'];
      let n = 0;
      demoTimer = setInterval(() => {
        n++;
        const user = names[Math.floor(Math.random() * names.length)]!;
        const ev: LiveEvent[] = [
          { type: 'comment', user, text: 'x', command: dirs[Math.floor(Math.random() * 4)]! },
        ];
        if (n % 25 === 0) ev.push({ type: 'gift', user, giftName: 'Rosa', coins: 1, count: 1, giftId: 'rose', effect: { kind: 'apples', amount: 1 } });
        if (n % 70 === 0) ev.push({ type: 'gift', user, giftName: 'Perfume', coins: 20, count: 1, giftId: 'perfume', effect: { kind: 'bombs', amount: 5 } });
        if (n % 55 === 0) ev.push({ type: 'follow', user });
        if (n % 40 === 0) ev.push({ type: 'like', user, count: 100 });
        ev.forEach((e) => session.handleEvent(e));
      }, 350);
    }

    const unlock = () => sfx.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      if (now - last < 1000 / fps - 3) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const dt = now - last;
      last = now;
      session.update(dt, now);
      if (!demo && client && !connected && now - startedAt > 2500) warning = 'Sem conexão com o worker. Verifique o link da overlay e se o worker está no ar.';
      else if (connected || demo) warning = null;
      renderer.render(session, { warning });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      if (demoTimer) clearInterval(demoTimer);
      client?.close();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      document.body.classList.remove('overlay-mode');
    };
  }, []);

  return <canvas ref={canvasRef} className="overlay-canvas" />;
}
