'use client';

import { useEffect, useRef } from 'react';
import { DEFAULT_SETTINGS, FRAME_45, applyFormat45, applyVideoMode, isVideoMode, parseVideoSource, sanitizeSettings, type Direction, type GameSettings, type LiveEvent } from '@startlive/shared';
import { OverlayRenderer } from '@/game/renderer';
import { Sfx } from '@/game/sfx';
import { GameSession } from '@/game/session';
import { AUDIO_ACCEPT, MEDIA_ACCEPT, loadLocalMedia, saveLocalMedia, type LocalMedia } from '@/lib/localvideo';
import { AudioViz, type VizMode } from '@/lib/audio-viz';
import { WorkerClient } from '@/lib/ws-client';

/**
 * Overlay para OBS / TikTok LIVE Studio.
 * URL: /overlay?ws=<url do worker>&token=<token da overlay>
 * Opcionais: &mute=1 (sem som) · &demo=1 (eventos falsos locais, sem worker) · &fps=60 (limite de quadros) · &yt=<link do YouTube>&yv=0-100 (música de fundo) · &cam=2d (visão de cima, sem 3D) · &fx=0 (sem animações) · &viz=sim|mic|file|off (barras de som) · &q=0.3–1 (qualidade/resolução fixa; sem isso ajusta sozinho)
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

    // Vídeo na tela (&vm=modo &vid=link|cam|tela &vs=1 som &vx/vy/vw/vh no modo livre): reorganiza o jogo ao redor dele.
    const vmRaw = q.get('vm');
    const vmode = isVideoMode(vmRaw) ? vmRaw : null;
    const vsrc = vmode ? parseVideoSource(q.get('vid') ?? '') : null;
    const free = { x: Number(q.get('vx')), y: Number(q.get('vy')), w: Number(q.get('vw')), h: Number(q.get('vh')) };
    const videoRect = vmode ? applyVideoMode(DEFAULT_SETTINGS.layout, vmode, free).rect : null;
    // Formato 4:5 (padrão): quadro centralizado e o resto preto. &ar=916 volta para a tela vertical inteira. Com vídeo na tela, fica 9:16.
    const fmt45 = !vmode && q.get('ar') !== '916';
    const withVideo = (s: GameSettings): GameSettings => (vmode ? { ...s, layout: applyVideoMode(s.layout, vmode, free).layout } : fmt45 ? { ...s, layout: applyFormat45(s.layout) } : s);

    // Animações (&fx=0 desliga, para PC fraco) e visualizador de som (&viz=sim|mic|file|off).
    const fxOn = q.get('fx') !== '0';
    const vizRaw = q.get('viz');
    const vizMode: VizMode = vizRaw === 'off' || vizRaw === 'mic' || vizRaw === 'file' ? vizRaw : 'sim';
    const viz = new AudioViz(fxOn ? vizMode : 'off');
    if (fxOn && vizMode === 'mic') void viz.startMic();

    const sfx = new Sfx();
    const session = new GameSession(withVideo(DEFAULT_SETTINGS), sfx);
    session.fx = fxOn;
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
    renderer.view3d = q.get('cam') !== '2d';
    if (fmt45) renderer.frame = { y: FRAME_45.y, h: FRAME_45.h };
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
              session.applySettings(withVideo(sanitizeSettings(msg.settings)));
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
    // Música enviada do aparelho (&yt=arquivo): toca em loop e as barras seguem o som DE VERDADE.
    let musicEl: HTMLAudioElement | null = null;
    let musicPill: HTMLButtonElement | null = null;
    if (ytRaw === 'arquivo') {
      const playFile = (blob: Blob) => {
        musicEl?.pause();
        musicEl = new Audio(URL.createObjectURL(blob));
        musicEl.loop = true;
        musicEl.volume = ytVol / 100;
        viz.attachElement(musicEl, true);
        void musicEl.play().catch(() => undefined);
        musicPill?.remove();
        musicPill = null;
      };
      const askFile = () => {
        musicPill = document.createElement('button');
        musicPill.textContent = '🎵 Toque para escolher a música deste aparelho';
        musicPill.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:9;padding:8px 14px;border-radius:999px;border:0;background:#4fe3ffe6;color:#04202a;font:700 13px system-ui';
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = AUDIO_ACCEPT;
        inp.onchange = async () => {
          const f = inp.files?.[0];
          if (!f) return;
          await saveLocalMedia(f, 'music').catch(() => undefined);
          playFile(f);
        };
        musicPill.onclick = () => inp.click();
        document.body.appendChild(musicPill);
      };
      loadLocalMedia('music').then((m) => (m ? playFile(m.blob) : askFile()));
    } else if (ytRaw) {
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

    // Caixa do vídeo: fica por cima do canvas, na área reservada pelo modo escolhido.
    let vbox: HTMLDivElement | null = null;
    const place = () => {
      if (!vbox || !videoRect) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const sc = Math.min(vw / 1080, vh / 1920);
      const ox = (vw - 1080 * sc) / 2;
      const oy = (vh - 1920 * sc) / 2;
      const w = videoRect.w * sc;
      const h = videoRect.h * sc;
      Object.assign(vbox.style, { left: `${ox + videoRect.x * sc}px`, top: `${oy + videoRect.y * sc}px`, width: `${w}px`, height: `${h}px` });
      const inner = vbox.firstElementChild as HTMLElement | null;
      if (inner?.dataset.ar === '16:9') {
        // "cover" para o iframe do YouTube: preenche a caixa cortando as sobras.
        const iw = Math.max(w, (h * 16) / 9);
        const ih = (iw * 9) / 16;
        Object.assign(inner.style, { width: `${iw}px`, height: `${ih}px`, left: `${(w - iw) / 2}px`, top: `${(h - ih) / 2}px` });
      }
    };
    if (vmode && videoRect) {
      vbox = document.createElement('div');
      vbox.style.cssText = 'position:fixed;overflow:hidden;background:#000;border-radius:14px;border:2px solid rgba(255,255,255,.35);z-index:5;';
      const sound = q.get('vs') === '1';
      const note = (t: string) => {
        const d = document.createElement('div');
        d.textContent = t;
        d.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:12px;color:#fff;font:600 14px system-ui;background:#1a1240';
        vbox!.replaceChildren(d);
        return d;
      };
      const useStream = (stream: MediaStream) => {
        const v = document.createElement('video');
        v.srcObject = stream;
        v.autoplay = true;
        v.muted = true;
        v.playsInline = true;
        v.style.cssText = 'width:100%;height:100%;object-fit:cover';
        vbox!.replaceChildren(v);
      };
      let objUrl = '';
      const showLocal = (m: LocalMedia) => {
        if (objUrl) URL.revokeObjectURL(objUrl);
        objUrl = URL.createObjectURL(m.blob);
        const isImg = m.type.startsWith('image/');
        const el = document.createElement(isImg ? 'img' : 'video') as HTMLImageElement & HTMLVideoElement;
        el.src = objUrl;
        el.style.cssText = 'width:100%;height:100%;object-fit:cover';
        if (!isImg) {
          el.autoplay = true;
          el.loop = true;
          el.muted = !(sound || vizMode === 'file');
          el.playsInline = true;
          viz.attachElement(el);
          el.onerror = () => pickLocal('Esse formato não abre aqui. Tente um .mp4 (H.264) ou .webm.');
        }
        const change = document.createElement('button');
        change.textContent = '📁 Trocar';
        change.style.cssText = 'position:absolute;left:6px;top:6px;z-index:2;opacity:0;transition:opacity .2s;padding:6px 10px;border-radius:8px;border:0;background:#ffd23f;font:700 12px system-ui';
        vbox!.onmouseenter = () => (change.style.opacity = '1');
        vbox!.onmouseleave = () => (change.style.opacity = '0');
        change.onclick = () => pickLocal();
        vbox!.replaceChildren(el, change);
      };
      const pickLocal = (msg = '📁 Toque aqui para escolher o vídeo (ou imagem) deste aparelho') => {
        const d = note(msg);
        d.style.cursor = 'pointer';
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = MEDIA_ACCEPT;
        inp.onchange = async () => {
          const f = inp.files?.[0];
          if (!f) return;
          await saveLocalMedia(f).catch(() => undefined);
          showLocal({ blob: f, name: f.name, type: f.type });
        };
        d.onclick = () => inp.click();
      };
      if (!vsrc) note('📺 Escolha o vídeo no painel (link do YouTube, .mp4 ou arquivo)');
      else if (vsrc.kind === 'local') {
        note('Carregando vídeo…');
        loadLocalMedia().then((m) => (m ? showLocal(m) : pickLocal()));
      }
      else if (vsrc.kind === 'youtube') {
        const f = document.createElement('iframe');
        f.dataset.ar = '16:9';
        const base = vsrc.id ? `https://www.youtube.com/embed/${vsrc.id}` : 'https://www.youtube.com/embed';
        const loop = vsrc.list ? `list=${vsrc.list}&loop=1` : `loop=1&playlist=${vsrc.id}`;
        f.src = `${base}?autoplay=1&mute=${sound ? 0 : 1}&controls=0&playsinline=1&rel=0&modestbranding=1&${loop}`;
        f.allow = 'autoplay; encrypted-media';
        f.style.cssText = 'position:absolute;border:0;pointer-events:none';
        vbox.appendChild(f);
      } else if (vsrc.kind === 'file') {
        const v = document.createElement('video');
        v.src = vsrc.url;
        v.autoplay = true;
        v.loop = true;
        v.muted = !sound;
        v.playsInline = true;
        v.style.cssText = 'width:100%;height:100%;object-fit:cover';
        v.onerror = () => note('Não consegui abrir esse vídeo. Use um link https direto de .mp4.');
        vbox.appendChild(v);
      } else if (vsrc.kind === 'camera') {
        note('📷 Liberando a câmera…');
        navigator.mediaDevices
          ?.getUserMedia({ video: { facingMode: 'user' }, audio: false })
          .then(useStream)
          .catch(() => note('Sem permissão para a câmera (ou o aparelho não tem).'));
      } else {
        const d = note('🖥️ Toque aqui para compartilhar a tela');
        d.style.cursor = 'pointer';
        d.onclick = () => {
          if (!navigator.mediaDevices?.getDisplayMedia) return void note('Este navegador não permite compartilhar a tela. Use no PC.');
          navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }).then(useStream).catch(() => note('Compartilhamento cancelado. Toque para tentar de novo.'));
        };
      }
      document.body.appendChild(vbox);
      place();
      window.addEventListener('resize', place);
    }

    const unlock = () => {
      viz.resume();
      if (musicEl?.paused) void musicEl.play().catch(() => undefined);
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
      session.audio = viz.update(dt);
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
      musicEl?.pause();
      musicPill?.remove();
      vbox?.remove();
      window.removeEventListener('resize', place);
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('click', unlock);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      document.body.classList.remove('overlay-mode');
    };
  }, []);

  return <canvas ref={canvasRef} className="overlay-canvas" />;
}
