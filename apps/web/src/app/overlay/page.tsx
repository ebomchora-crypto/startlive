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
 * Opcionais: &mute=1 (sem som) · &demo=1 (eventos falsos locais, sem worker) · &fps=60 (limite de quadros) · &yt=<link do YouTube>&yv=0-100 (música de fundo) · &q=0.3–1 (qualidade/resolução fixa; sem isso ajusta sozinho)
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
    // Limite de quadros por segundo (padrão 60, bem fluido): alivia PCs fracos.
    const fps = Math.min(60, Math.max(5, Number(q.get('fps')) || 60));
    const demo = q.get('demo') === '1';

    const sfx = new Sfx();
    const session = new GameSession(DEFAULT_SETTINGS, sfx);
    if (mute) sfx.enabled = false;
    const keepMuted = () => {
      if (mute) sfx.enabled = false;
    };
    const qFixed = Number(q.get('q'));
    const fixedScale = qFixed > 0 ? Math.min(1, Math.max(0.3, qFixed)) : null;
    // Resolução automática: não desenha mais pixels do que a tela mostra, e baixa sozinha se o aparelho engasgar.
    const cssW = () => canvas.clientWidth || window.innerWidth;
    let scale = fixedScale ?? Math.min(1, Math.max(0.4, (cssW() * (window.devicePixelRatio || 1)) / 1080));
    const renderer = new OverlayRenderer(canvas, scale);
    let costSum = 0;
    let costN = 0;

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
        if (n % 25 === 0) ev.push({ type: 'gift', user, giftName: 'Rosa', coins: 1, count: 1, giftId: 'rose', effect: { apples: 1, bombs: 0, end: false } });
        if (n % 70 === 0) ev.push({ type: 'gift', user, giftName: 'Antena parabólica', coins: 300, count: 1, giftId: 'satellite-dish', effect: { apples: 0, bombs: 50, end: false } });
        if (n % 55 === 0) ev.push({ type: 'follow', user });
        if (n % 40 === 0) ev.push({ type: 'like', user, count: 100 });
        ev.forEach((e) => session.handleEvent(e));
      }, 350);
    }

    // Navegadores (e o celular) só liberam o som depois de um toque: mostra um aviso até liberar. No OBS já nasce liberado.
    const hint = document.createElement('button');
    hint.textContent = '🔊 Toque para ativar o som';
    hint.style.cssText = 'position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:9;padding:8px 14px;border-radius:999px;border:0;background:#ffd23fe6;color:#2a1a00;font:700 13px system-ui;display:none';
    if (!mute) document.body.appendChild(hint);
    // Música de fundo do YouTube (player escondido, em loop).
    const ytRaw = q.get('yt') ?? '';
    const ytVol = Math.min(100, Math.max(0, Number(q.get('yv')) || 40));
    let ytFrame: HTMLIFrameElement | null = null;
    const ytCmd = (func: string, args: unknown[] = []) =>
      ytFrame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    if (ytRaw) {
      let id = '';
      let list = '';
      try {
        const u = new URL(ytRaw);
        list = u.searchParams.get('list') ?? '';
        id = u.hostname.includes('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v') ?? u.pathname.split('/').filter(Boolean).pop() ?? '';
      } catch {
        id = ytRaw;
      }
      id = id.replace(/[^\w-]/g, '');
      list = list.replace(/[^\w-]/g, '');
      if (id || list) {
        ytFrame = document.createElement('iframe');
        const base = id ? `https://www.youtube.com/embed/${id}` : 'https://www.youtube.com/embed';
        const loop = list ? `list=${list}&loop=1` : `loop=1&playlist=${id}`;
        ytFrame.src = `${base}?autoplay=1&controls=0&enablejsapi=1&${loop}`;
        ytFrame.allow = 'autoplay; encrypted-media';
        ytFrame.style.cssText = 'position:fixed;left:-300px;top:0;width:200px;height:200px;border:0;opacity:0.01;pointer-events:none';
        ytFrame.onload = () => {
          setTimeout(() => {
            ytCmd('setVolume', [ytVol]);
            ytCmd('playVideo');
          }, 1200);
        };
        document.body.appendChild(ytFrame);
      }
    }

    const unlock = () => {
      ytCmd('playVideo');
      sfx.unlock();
      hint.style.display = 'none';
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('touchend', unlock);
    window.addEventListener('click', unlock);
    window.addEventListener('keydown', unlock);
    const hintTimer = setInterval(() => {
      hint.style.display = !mute && !sfx.running ? 'block' : 'none';
    }, 1000);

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
      const t0 = performance.now();
      renderer.render(session, { warning });
      costSum += performance.now() - t0;
      if (++costN >= 60) {
        const avg = costSum / costN;
        costSum = 0;
        costN = 0;
        if (!fixedScale && avg > 1000 / fps * 0.6 && scale > 0.4) {
          scale = Math.max(0.4, scale - 0.15);
          renderer.setScale(scale);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      if (demoTimer) clearInterval(demoTimer);
      client?.close();
      clearInterval(hintTimer);
      hint.remove();
      ytFrame?.remove();
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('click', unlock);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      document.body.classList.remove('overlay-mode');
    };
  }, []);

  return <canvas ref={canvasRef} className="overlay-canvas" />;
}
