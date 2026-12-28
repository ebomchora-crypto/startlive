'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BOARD_PRESETS,
  DEFAULT_SETTINGS,
  DEFAULT_THEME,
  GIFTS,
  SNAKE_STYLE_LABEL,
  THEME_PRESETS,
  type SnakeStyle,
  type Theme,
  SETTINGS_LIMITS,
  describeEffect,
  sanitizeSettings,
  type Autopilot,
  type BoardSize,
  type GameSettings,
  type LiveEvent,
  type RawLiveEvent,
  type ServerMessage,
  type StatusInfo,
  VIDEO_MODES,
  VIDEO_MODE_IDS,
  type VideoModeId,
} from '@startlive/shared';
import { LayoutEditor } from '@/components/LayoutEditor';
import { fakeChat, fakeUser, pick } from '@/lib/fake';
import { DEFAULT_WORKER_URL, loadPanel, savePanel } from '@/lib/storage';
import { AUDIO_ACCEPT, MEDIA_ACCEPT, saveLocalMedia } from '@/lib/localvideo';
import { WorkerClient } from '@/lib/ws-client';

type LinkState = 'idle' | 'connecting' | 'open' | 'failed';

interface LogLine {
  id: number;
  text: string;
  ignored?: boolean;
}

const COLOR_FIELDS: [keyof Theme, string][] = [
  ['snakeColor', 'Cobra (frente)'],
  ['snakeColor2', 'Cobra (cauda)'],
  ['appleColor', 'Maçã'],
  ['boardColor1', 'Tabuleiro 1'],
  ['boardColor2', 'Tabuleiro 2'],
  ['frameColor1', 'Moldura 1'],
  ['frameColor2', 'Moldura 2'],
  ['bgColor1', 'Fundo 1'],
  ['bgColor2', 'Fundo 2'],
];

type TabId = 'connect' | 'game' | 'look' | 'gifts' | 'test' | 'live';
const TABS: [TabId, string, string][] = [
  ['connect', '🔌', 'Conectar'],
  ['live', '📺', 'Ao vivo'],
  ['game', '⚙️', 'Jogo'],
  ['look', '🎨', 'Visual'],
  ['gifts', '🎁', 'Presentes'],
  ['test', '🧪', 'Testar'],
];

const STATE_LABEL: Record<StatusInfo['state'], string> = {
  disconnected: 'Desconectado',
  connecting: 'Conectando',
  live: 'Ao vivo',
  error: 'Erro',
};

function describeEvent(e: LiveEvent): string {
  switch (e.type) {
    case 'comment':
      return e.command ? `💬 ${e.user}: ${e.text}  → voto ${e.command}` : `💬 ${e.user}: ${e.text}  (não é comando, ignorado no jogo)`;
    case 'gift':
      return `🎁 ${e.user} mandou ${e.giftName} x${e.count} → ${describeEffect(e.effect, e.count)}${e.giftId ? '' : ' (presente fora da tabela)'}`;
    case 'follow':
      return `➕ ${e.user} seguiu`;
    case 'like':
      return `❤️ ${e.user} mandou ${e.count} likes`;
    case 'share':
      return `🔁 ${e.user} compartilhou`;
  }
}

export default function PanelPage() {
  const [ready, setReady] = useState(false);
  const [workerUrl, setWorkerUrl] = useState(DEFAULT_WORKER_URL);
  const [adminToken, setAdminToken] = useState('');
  const [username, setUsername] = useState('');
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [link, setLink] = useState<LinkState>('idle');
  const [status, setStatus] = useState<StatusInfo>({ state: 'disconnected', username: null });
  const [overlayToken, setOverlayToken] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [copied, setCopied] = useState(false);
  const [music, setMusic] = useState('');
  const [musicVol, setMusicVol] = useState(40);
  const [video, setVideo] = useState<{ mode: VideoModeId | ''; src: string; sound: boolean; ver?: number; x: number; y: number; w: number; h: number }>({ mode: '', src: '', sound: false, x: 40, y: 20, w: 500, h: 280 });
  const [origin, setOrigin] = useState('');

  const clientRef = useRef<WorkerClient | null>(null);
  const localSettingsRef = useRef<GameSettings | null>(null);
  const logId = useRef(0);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ----- carrega o que foi salvo neste navegador (e aceita ?admin=TOKEN&worker=URL) ----- */
  useEffect(() => {
    const saved = loadPanel();
    const q = new URLSearchParams(window.location.search);
    const qAdmin = q.get('admin');
    const qWorker = q.get('worker');
    if (qAdmin || qWorker) {
      // O token vai para o localStorage e sai da barra de endereço.
      if (qAdmin) saved.adminToken = qAdmin;
      if (qWorker) saved.workerUrl = qWorker;
      savePanel({ adminToken: saved.adminToken, workerUrl: saved.workerUrl });
      window.history.replaceState(null, '', window.location.pathname);
    }
    setWorkerUrl(saved.workerUrl);
    setAdminToken(saved.adminToken);
    setUsername(saved.username);
    if (saved.settings) {
      setSettings(saved.settings);
      localSettingsRef.current = saved.settings;
    }
    setOrigin(window.location.origin);
    setReady(true);
  }, []);

  /* ----- conexão com o worker ----- */
  const addLog = useCallback((text: string, ignored = false) => {
    setLog((prev) => [{ id: ++logId.current, text, ignored }, ...prev].slice(0, 40));
  }, []);

  useEffect(() => {
    if (!ready) return;
    clientRef.current?.close();
    clientRef.current = null;
    setOverlayToken(null);
    if (!adminToken.trim() || !workerUrl.trim()) {
      setLink('idle');
      return;
    }
    setLink('connecting');
    const client = new WorkerClient({
      url: workerUrl,
      role: 'admin',
      token: adminToken.trim(),
      onOpen: () => setLink('open'),
      onClose: ({ everOpened }) => setLink(everOpened ? 'connecting' : 'failed'),
      onMessage: (msg: ServerMessage) => {
        if (msg.type === 'hello') {
          setStatus(msg.status);
          if (msg.overlayToken) setOverlayToken(msg.overlayToken);
          // Se este navegador tem configurações salvas, elas valem (o worker na nuvem pode ter reiniciado).
          const local = localSettingsRef.current;
          if (local) client.send({ type: 'settings', settings: local });
          else setSettings(msg.settings);
        } else if (msg.type === 'status') {
          setStatus(msg.status);
        } else if (msg.type === 'settings') {
          // Este painel é a fonte das configurações: ignora o eco do worker (evita tremer ao arrastar no editor).
          if (!localSettingsRef.current) setSettings(msg.settings);
        } else if (msg.type === 'event') {
          // Votos (comandos de direção) não entram no log.
          if (!(msg.event.type === 'comment' && msg.event.command)) {
            addLog(describeEvent(msg.event), msg.event.type === 'comment');
          }
        }
      },
    });
    clientRef.current = client;
    client.connect();
    return () => client.close();
  }, [ready, workerUrl, adminToken, addLog]);

  /* ----- ações ----- */
  const updateSettings = (patch: Partial<GameSettings>) => {
    const next = sanitizeSettings({ ...settings, ...patch });
    setSettings(next);
    localSettingsRef.current = next;
    savePanel({ settings: next });
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => clientRef.current?.send({ type: 'settings', settings: next }), 150);
  };

  const updateTheme = (patch: Partial<Theme>) => updateSettings({ theme: { ...settings.theme, ...patch } });

  // A pré-visualização ocupa todo o espaço livre da área "Ao vivo" (proporção 9:16 fixa).
  const [previewH, setPreviewH] = useState(760);
  const [mode, setMode] = useState<'live' | 'edit'>('live');
  const [tab, setTab] = useState<TabId>('connect');
  const [wide, setWide] = useState(true);
  const liveRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1000px)');
    const onMq = () => {
      setWide(mq.matches);
      if (mq.matches) setTab((t) => (t === 'live' ? 'connect' : t));
    };
    onMq();
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);
  useEffect(() => {
    const el = liveRef.current;
    const fit = () => {
      const w = el?.clientWidth ?? window.innerWidth;
      const h = (el?.clientHeight ?? window.innerHeight) - 112; // espaço do botão de editar + margens
      setPreviewH(Math.max(260, Math.floor(Math.min(h, (w - 32) / 0.5625))));
    };
    fit();
    const ro = el ? new ResizeObserver(fit) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [mode, tab, wide]);
  const showPreview = wide || tab === 'live';

  const sim = (event: RawLiveEvent) => {
    if (!clientRef.current?.send({ type: 'simulate', event })) addLog('⚠ Sem conexão com o worker.', true);
  };

  const isLiveActive = status.state !== 'disconnected';
  const toggleConnect = () => {
    if (isLiveActive) {
      clientRef.current?.send({ type: 'disconnect' });
    } else {
      const u = username.trim();
      if (!u) return;
      savePanel({ username: u });
      clientRef.current?.send({ type: 'connect', username: u });
    }
  };

  useEffect(() => {
    try {
      setMusic(localStorage.getItem('startlive.music') ?? '');
      setMusicVol(Number(localStorage.getItem('startlive.musicVol') ?? 40) || 40);
      const f = localStorage.getItem('startlive.fx');
      if (f) setFxCfg((cur) => ({ ...cur, ...(JSON.parse(f) as object) }));
      const v = localStorage.getItem('startlive.video');
      if (v) setVideo((cur) => ({ ...cur, ...(JSON.parse(v) as object) }));
    } catch {}
  }, []);
  const [fileName, setFileName] = useState('');
  const [musicName, setMusicName] = useState('');
  const [fxCfg, setFxCfg] = useState<{ on: boolean; viz: 'sim' | 'mic' | 'file' | 'off'; ar916?: boolean; cam2d?: boolean }>({ on: true, viz: 'sim' });
  const saveFx = (patch: Partial<typeof fxCfg>) => {
    const next = { ...fxCfg, ...patch };
    setFxCfg(next);
    try {
      localStorage.setItem('startlive.fx', JSON.stringify(next));
    } catch {}
  };
  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      await saveLocalMedia(f);
      setFileName(f.name);
      saveVideo({ src: 'arquivo', ver: Date.now() });
    } catch {
      setFileName('Não consegui salvar esse arquivo (muito grande?)');
    }
  };
  const saveVideo = (patch: Partial<typeof video>) => {
    const next = { ...video, ...patch };
    setVideo(next);
    try {
      localStorage.setItem('startlive.video', JSON.stringify(next));
    } catch {}
  };
  const saveMusic = (url: string, vol: number) => {
    setMusic(url);
    setMusicVol(vol);
    try {
      localStorage.setItem('startlive.music', url);
      localStorage.setItem('startlive.musicVol', String(vol));
    } catch {}
  };

  const overlayUrl = useMemo(() => {
    if (!overlayToken || !origin) return '';
    const ws = encodeURIComponent(workerUrl.trim().replace(/\/+$/, ''));
    const yt = music.trim() ? `&yt=${encodeURIComponent(music.trim())}&yv=${musicVol}` : '';
    const vd = video.mode
      ? `&vm=${video.mode}&vid=${encodeURIComponent(video.src.trim())}&vs=${video.sound ? 1 : 0}${video.ver ? `&vv=${video.ver}` : ''}` +
        (video.mode === 'livre' ? `&vx=${video.x}&vy=${video.y}&vw=${video.w}&vh=${video.h}` : '')
      : '';
    const fxq = (fxCfg.on ? '' : '&fx=0') + (fxCfg.viz !== 'sim' ? `&viz=${fxCfg.viz}` : '') + (fxCfg.ar916 ? '&ar=916' : '') + (fxCfg.cam2d ? '&cam=2d' : '');
    return `${origin}/overlay?ws=${ws}&token=${overlayToken}${yt}${vd}${fxq}`;
  }, [overlayToken, origin, workerUrl, music, musicVol, video, fxCfg]);

  const copy = async () => {
    if (!overlayUrl) return;
    try {
      await navigator.clipboard.writeText(overlayUrl);
    } catch {
      const el = document.getElementById('overlay-url') as HTMLInputElement | null;
      el?.select();
      document.execCommand('copy');
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const linkReady = link === 'open';
  const sec = settings.voteWindowMs / 1000;

  if (!ready) return null;

  return (
    <main className="app">
      <header className="topbar">
        <h1>🐍 StartLive</h1>
        <span className={`badge ${status.state === 'live' ? 'live' : status.state}`}><span className="dot" /> {linkReady ? STATE_LABEL[status.state] : 'Sem worker'}</span>
      </header>
      {mode === 'edit' ? (
        <div className="edit-wrap"><LayoutEditor layout={settings.layout} settings={settings} height={Math.min(previewH, 900)} onChange={(layout) => updateSettings({ layout })} onClose={() => setMode('live')} /></div>
      ) : (
      <div className={`shell${tab === 'live' ? ' is-live' : ''}`}>
        <nav className="tabbar">
          {TABS.map(([id, icon, label]) => (
            <button key={id} type="button" className={tab === id ? 'on' : ''} onClick={() => setTab(id)}><span>{icon}</span><b>{label}</b></button>
          ))}
        </nav>
        <div className="pane">
          <div className={`tab${tab === 'connect' ? ' on' : ''}`}>
          <section className="card steps">
            <h2>Começar em 3 passos</h2>

            <div className={`step ${linkReady ? 'done' : ''}`}>
              <div className="step-head">
                <span className="step-num">{linkReady ? '✓' : '1'}</span>
                <b>Conectar ao worker</b>
                <span className={`badge ${linkReady ? 'live' : link === 'connecting' ? 'connecting' : link === 'failed' ? 'error' : ''}`}>
                  <span className="dot" /> {linkReady ? 'conectado' : link === 'connecting' ? 'conectando…' : link === 'failed' ? 'falhou' : 'falta o token'}
                </span>
              </div>
              {!adminToken.trim() && (
                <p className="hint">Cole o <b>token de admin</b> abaixo (só na primeira vez, o navegador guarda).</p>
              )}
              {link === 'failed' && <p className="msg err">Não consegui falar com o worker. Ele pode estar acordando (leva ~50s): abra <b>{workerUrl.replace(/^ws/, 'http').replace(/\/+$/, '')}/health</b> numa aba, espere aparecer ok e volte.</p>}
              <details className="advanced" open={!linkReady}>
                <summary>Avançado: token e URL do worker</summary>
                <div className="field">
                  <label htmlFor="admin">Token de admin (ADMIN_TOKEN do worker)</label>
                  <input id="admin" type="password" autoComplete="off" value={adminToken} onChange={(e) => { setAdminToken(e.target.value); savePanel({ adminToken: e.target.value }); }} placeholder="cole aqui o token do worker" />
                  <p className="hint">Fica salvo só neste navegador. Nunca peça nem use a senha do TikTok: a conexão é feita só pelo @.</p>
                </div>
                <div className="field">
                  <label htmlFor="worker">URL do worker</label>
                  <input id="worker" type="text" value={workerUrl} onChange={(e) => { setWorkerUrl(e.target.value); savePanel({ workerUrl: e.target.value }); }} placeholder="ws://localhost:8787" />
                </div>
              </details>
            </div>

            <div className={`step ${overlayUrl ? 'done' : 'off'}`}>
              <div className="step-head">
                <span className="step-num">{overlayUrl ? '✓' : '2'}</span>
                <b>Abrir o jogo (é essa tela que vai ao ar)</b>
              </div>
              <div className="row">
                {overlayUrl ? (
                  <a href={overlayUrl} target="_blank" rel="noreferrer"><button type="button" className="big">🎮 Abrir o jogo</button></a>
                ) : (
                  <button type="button" className="big" disabled>🎮 Abrir o jogo</button>
                )}
                <button type="button" className="ghost" onClick={copy} disabled={!overlayUrl}>{copied ? 'Copiado ✓' : 'Copiar link'}</button>
              </div>
              <p className="hint">No celular: deixe o jogo aberto numa aba e inicie a live em <b>Jogo para celular</b>. No PC (OBS): use o link como Fonte → Navegador, 1080×1920.</p>
              <details className="advanced">
                <summary>Ver o link do jogo</summary>
                <div className="linkbox">
                  <input id="overlay-url" type="text" readOnly value={overlayUrl || 'Conecte ao worker para gerar o link…'} onFocus={(e) => e.currentTarget.select()} />
                </div>
                <p className="hint">O link contém um token secreto: só quem tem o link consegue <b>assistir</b> o jogo e ele nunca controla o worker. Não compartilhe em público.</p>
              </details>
            </div>

            <div className={`step ${isLiveActive ? 'done' : linkReady ? '' : 'off'}`}>
              <div className="step-head">
                <span className="step-num">{status.state === 'live' ? '✓' : '3'}</span>
                <b>Conectar à sua live</b>
                <span className={`badge ${status.state === 'live' ? 'live' : status.state}`}>
                  <span className="dot" /> {STATE_LABEL[status.state]}
                  {status.username ? ` · @${status.username}` : ''}
                </span>
              </div>
              <p className="hint">Inicie a live no TikTok primeiro. Se ainda não estiver no ar, pode tocar em conectar mesmo assim: ele tenta de novo sozinho.</p>
              <div className="field">
                <label htmlFor="user">@ do TikTok</label>
                <input id="user" type="text" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="@seu_usuario" disabled={isLiveActive} onKeyDown={(e) => e.key === 'Enter' && linkReady && toggleConnect()} />
              </div>
              <div className="row">
                <button className={`big ${isLiveActive ? 'danger' : ''}`} onClick={toggleConnect} disabled={!linkReady || (!isLiveActive && !username.trim())}>
                  {isLiveActive ? 'Desconectar da live' : 'Conectar à live'}
                </button>
              </div>
              {status.message && status.state !== 'disconnected' && (
                <p className={`msg ${status.state === 'error' ? 'err' : ''}`}>
                  {status.message}
                  {status.retryInSec !== undefined && status.state === 'error' ? ` Nova tentativa em ${status.retryInSec}s.` : ''}
                </p>
              )}
            </div>
          </section>
          </div>
          <div className={`tab${tab === 'game' ? ' on' : ''}`}>
          <section className="card">
            <h2>Configurações do jogo</h2>

            <div className="field">
              <div className="slider-head"><label>Velocidade da cobra</label><span className="val">{settings.speed} passos/s</span></div>
              <input type="range" min={SETTINGS_LIMITS.speed.min} max={SETTINGS_LIMITS.speed.max} step={1} value={settings.speed} onChange={(e) => updateSettings({ speed: Number(e.target.value) })} />
            </div>

            <div className="field">
              <label htmlFor="auto">Piloto automático (cobra que não morre)</label>
              <select id="auto" value={settings.autopilot} onChange={(e) => updateSettings({ autopilot: e.target.value as Autopilot })}>
                <option value="full">🤖 Total — joga sozinha e zera o jogo; o chat manda quando é seguro</option>
                <option value="safe">🛡️ Anti-batida — segue o chat, mas nunca faz jogada fatal</option>
                <option value="off">Desligado — só o chat (a cobra pode morrer)</option>
              </select>
              <p className="hint">Com o piloto, a cobra enche o tabuleiro e o jogo é zerado (🏆). Velocidade maior zera mais rápido.</p>
            </div>

            <div className="field">
              <label htmlFor="board">Tamanho do tabuleiro</label>
              <select id="board" value={settings.board} onChange={(e) => updateSettings({ board: e.target.value as BoardSize })}>
                {(Object.keys(BOARD_PRESETS) as BoardSize[]).map((k) => (
                  <option key={k} value={k}>{BOARD_PRESETS[k].label}</option>
                ))}
              </select>
              <p className="hint">Trocar o tamanho reinicia a rodada atual.</p>
            </div>

            <div className="field">
              <div className="slider-head"><label>Tempo de votação dos comandos</label><span className="val">{sec.toFixed(1)} s</span></div>
              <input type="range" min={SETTINGS_LIMITS.voteWindowMs.min} max={SETTINGS_LIMITS.voteWindowMs.max} step={100} value={settings.voteWindowMs} onChange={(e) => updateSettings({ voteWindowMs: Number(e.target.value) })} />
              <p className="hint">A direção mais votada nesse tempo vence. Cada pessoa vale 1 voto por votação.</p>
            </div>

            <label className="toggle"><span>🔊 Sons</span><input type="checkbox" checked={settings.sound} onChange={(e) => updateSettings({ sound: e.target.checked })} /></label>
            <label className="toggle"><span>🎁 Efeitos de presente no jogo<br /><span className="hint">Desligado: presentes só geram alerta e ranking (tabela de presentes abaixo).</span></span><input type="checkbox" checked={settings.giftEffects} onChange={(e) => updateSettings({ giftEffects: e.target.checked })} /></label>

          </section>
          </div>
          <div className={`tab${tab === 'look' ? ' on' : ''}`}>
          <section className="card">
            <h2>✨ Formato, animações e barras de som</h2>
            <label className="check"><input type="checkbox" checked={!fxCfg.cam2d} onChange={(e) => saveFx({ cam2d: !e.target.checked })} /> Câmera 3D na diagonal seguindo a cobra (desmarque para a visão de cima, mais leve)</label>
            <label className="check"><input type="checkbox" checked={!fxCfg.ar916} onChange={(e) => saveFx({ ar916: !e.target.checked })} /> Tela em 4:5 (o resto fica preto) — funciona melhor em vários celulares</label>
            <p className="hint">Fundo e tabuleiro com movimento, e barras que sobem e descem com o som. Depois de mudar, copie o link do jogo de novo no OBS.</p>
            <label className="check"><input type="checkbox" checked={fxCfg.on} onChange={(e) => saveFx({ on: e.target.checked })} /> Animações ligadas (desligue em PC fraco)</label>
            {fxCfg.on && (
              <label>Barras de som
                <select value={fxCfg.viz} onChange={(e) => saveFx({ viz: e.target.value as typeof fxCfg.viz })}>
                  <option value="sim">Automático: segue a música enviada de verdade (com YouTube só dá ritmo simulado)</option>
                  <option value="mic">Microfone (reage ao som de verdade)</option>
                  <option value="file">Som do vídeo enviado (reage de verdade)</option>
                  <option value="off">Sem barras</option>
                </select>
              </label>
            )}
            <p className="hint">Para as barras seguirem a música DE VERDADE, envie a música do aparelho (card 🎵 abaixo). O YouTube não deixa ler o som, então com link do YouTube as barras só simulam o ritmo.</p>
          </section>
          <section className="card">
            <h2>📺 Vídeo na tela da live</h2>
            <p className="hint">Mostra um vídeo junto do jogo (ex.: ½ tela vídeo, ½ tela cobrinha). Depois de mudar, copie o link do jogo de novo no OBS/LIVE Studio.</p>
            <label>Layout
              <select value={video.mode} onChange={(e) => saveVideo({ mode: e.target.value as VideoModeId | '' })}>
                <option value="">Sem vídeo (só o jogo)</option>
                {VIDEO_MODE_IDS.map((m) => (
                  <option key={m} value={m}>{VIDEO_MODES[m].label}</option>
                ))}
              </select>
            </label>
            {video.mode && (
              <>
                <input type="text" placeholder="Link do YouTube ou de um vídeo .mp4 (https://...)" value={['cam', 'tela', 'arquivo'].includes(video.src) ? '' : video.src} onChange={(e) => saveVideo({ src: e.target.value })} />
                <div className="row">
                  <label className={`btn ${video.src === 'arquivo' ? 'big' : 'ghost'}`} style={{ cursor: 'pointer', display: 'inline-block', textAlign: 'center' }}>
                    📁 Enviar vídeo/imagem do aparelho
                    <input type="file" accept={MEDIA_ACCEPT} style={{ display: 'none' }} onChange={(e) => void pickFile(e.target.files?.[0])} />
                  </label>
                  <button type="button" className={video.src === 'tela' ? 'big' : 'ghost'} onClick={() => saveVideo({ src: 'tela' })}>🖥️ Compartilhar tela (PC)</button>
                </div>
                {video.src === 'arquivo' && (
                  <p className="hint">{fileName ? `✓ ${fileName} — ` : '✓ Arquivo salvo neste navegador — '}no <b>OBS</b>: clique com o botão direito na fonte do navegador → <b>Interagir</b> → escolha o arquivo lá (fica salvo). Formatos: .mp4, .webm, .mov, .mkv, imagens e GIF (depende do navegador).</p>
                )}
                <label className="check"><input type="checkbox" checked={video.sound} onChange={(e) => saveVideo({ sound: e.target.checked })} /> Tocar o som do vídeo</label>
                {video.mode === 'livre' && (
                  <div className="row">
                    {(['x', 'y', 'w', 'h'] as const).map((k) => (
                      <label key={k}>{k === 'x' ? 'Esquerda' : k === 'y' ? 'Topo' : k === 'w' ? 'Largura' : 'Altura'}
                        <input type="number" min={0} max={1920} value={video[k]} onChange={(e) => saveVideo({ [k]: Number(e.target.value) })} />
                      </label>
                    ))}
                  </div>
                )}
                <p className="hint">Dica: "Compartilhar tela" mostra o que está rodando no seu PC. O arquivo enviado fica só no seu aparelho, não vai para a internet.</p>
              </>
            )}
          </section>
          <section className="card">
            <h2>🎵 Música de fundo (YouTube)</h2>
            <p className="hint">Cole o link de um vídeo ou playlist do YouTube. Toca em loop atrás do jogo. Depois de colar, copie o link do jogo de novo no OBS/LIVE Studio.</p>
            <input type="text" placeholder="https://www.youtube.com/watch?v=..." value={music === 'arquivo' ? '' : music} onChange={(e) => saveMusic(e.target.value, musicVol)} />
            <label className={`btn ${music === 'arquivo' ? 'big' : 'ghost'}`} style={{ cursor: 'pointer', display: 'inline-block', textAlign: 'center' }}>
              📁 Enviar música do aparelho (mp3, m4a, wav…) — as barras seguem o som de verdade
              <input type="file" accept={AUDIO_ACCEPT} style={{ display: 'none' }} onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try { await saveLocalMedia(f, 'music'); saveMusic('arquivo', musicVol); setMusicName(f.name); } catch { setMusicName('Não consegui salvar esse arquivo'); }
              }} />
            </label>
            {music === 'arquivo' && <p className="hint">✓ {musicName || 'Música salva neste navegador'} — no <b>OBS</b>: botão direito na fonte → <b>Interagir</b> → toque em "escolher a música" (fica salva).</p>}
            <label>Volume: {musicVol}%
              <input type="range" min={0} max={100} value={musicVol} onChange={(e) => saveMusic(music, Number(e.target.value))} />
            </label>
            {music && <button type="button" className="ghost" onClick={() => saveMusic('', musicVol)}>Remover música</button>}
          </section>
            <button type="button" className="big" onClick={() => setMode('edit')}>🎨 Editar a tela (como no Canva)</button>
          <section className="card">
            <h2>Aparência (cores e modelo da cobra)</h2>
            <div className="presets">
              {Object.entries(THEME_PRESETS).map(([k, p]) => (
                <button key={k} className="sim" onClick={() => updateSettings({ theme: { ...settings.theme, ...p.theme } as Theme })}>
                  <span className="swatch" style={{ background: `linear-gradient(90deg, ${p.theme.snakeColor}, ${p.theme.snakeColor2})` }} /> {p.label}
                </button>
              ))}
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="sstyle">Modelo da cobra</label>
              <select id="sstyle" value={settings.theme.snakeStyle} onChange={(e) => updateTheme({ snakeStyle: e.target.value as SnakeStyle })}>
                {(Object.keys(SNAKE_STYLE_LABEL) as SnakeStyle[]).map((k) => (
                  <option key={k} value={k}>{SNAKE_STYLE_LABEL[k]}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ttitle">Título do topo</label>
              <input id="ttitle" type="text" maxLength={30} value={settings.theme.title} onChange={(e) => updateTheme({ title: e.target.value })} />
            </div>
            <div className="colorgrid">
              {COLOR_FIELDS.map(([key, label]) => (
                <label key={key} className="colorfield">
                  <input type="color" value={settings.theme[key]} onChange={(e) => updateTheme({ [key]: e.target.value } as Partial<Theme>)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <button className="sim" style={{ marginTop: 10 }} onClick={() => updateSettings({ theme: DEFAULT_THEME })}>↩ Voltar ao visual padrão</button>
            <p className="hint">As mudanças aparecem na pré-visualização e na overlay do OBS na hora.</p>
          </section>
          </div>
          <div className={`tab${tab === 'gifts' ? ' on' : ''}`}>
          <section className="card">
            <h2>Presentes → efeitos</h2>
            <p className="hint" style={{ marginBottom: 10 }}>
              Vale por unidade: combo de 3 rosas = +3 maçãs. O efeito vale pelas moedas do presente (qualquer presente cai na faixa mais próxima); presente sem valor dá +1 maçã. Maçãs e bombas que não cabem no tabuleiro esperam na fila. Bombas somem sozinhas em 15 s e matam como a parede.
            </p>
            <div className="gifttable">
              {GIFTS.map((g) => (
                <div className="giftrow" key={g.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={g.image} alt={g.label} width={48} height={48} />
                  <div className="gname"><b>{g.label}</b><span>{g.coins.toLocaleString('pt-BR')} moeda{g.coins === 1 ? '' : 's'}</span></div>
                  <div className={`geffect ${g.effect.end ? 'end' : g.effect.bombs > 0 && g.effect.apples === 0 ? 'bombs' : 'apples'}`}>{g.effect.end ? '🦁' : g.effect.apples > 0 && g.effect.bombs > 0 ? '🍎💣' : g.effect.bombs > 0 ? '💣' : '🍎'} {describeEffect(g.effect)}</div>
                </div>
              ))}
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              Imagens: arte oficial dos presentes do TikTok (via tik.tools). O Leão só encerra a tela do jogo (“live encerrada”); ele não encerra a live do TikTok de verdade. Para trocar os efeitos, edite <code>packages/shared/src/gifts.ts</code>.
            </p>
          </section>
          </div>
          <div className={`tab${tab === 'test' ? ' on' : ''}`}>
          <section className="card">
            <h2>Simulador de eventos</h2>
            <p className="hint" style={{ marginBottom: 10 }}>Teste tudo sem estar ao vivo. Cada clique usa um nome de usuário falso.</p>
            <div className="simgrid">
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'comment', user: fakeUser(), text: 'cima' })}>⬆️ cima</button>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'comment', user: fakeUser(), text: 'baixo' })}>⬇️ baixo</button>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'comment', user: fakeUser(), text: 'esquerda' })}>⬅️ esq.</button>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'comment', user: fakeUser(), text: 'direita' })}>➡️ dir.</button>
            </div>
            <div className="simgrid two" style={{ marginTop: 8 }}>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'follow', user: `${fakeUser()}_${Math.floor(Math.random() * 900 + 100)}` })}>➕ Novo seguidor</button>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'like', user: fakeUser(), count: 100 })}>❤️ Rajada de likes (100)</button>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'comment', user: fakeUser(), text: fakeChat() })}>💬 Comentário aleatório</button>
              <button className="sim" disabled={!linkReady} onClick={() => sim({ type: 'share', user: fakeUser() })}>🔁 Compartilhamento</button>
            </div>
            <div className="giftgrid" style={{ marginTop: 8 }}>
              {GIFTS.map((g) => (
                <button
                  key={g.id}
                  className="sim gift"
                  disabled={!linkReady}
                  title={`${g.label}: ${describeEffect(g.effect)}`}
                  onClick={() => sim({ type: 'gift', user: fakeUser(), giftName: g.id === 'rosa' ? 'Rosa' : g.names[0]!, coins: g.coins, count: 1 })}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={g.image} alt="" width={36} height={36} />
                  <span>{g.label}</span>
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="sim" disabled={!linkReady} onClick={() => clientRef.current?.send({ type: 'reset' })}>🔄 Reiniciar jogo (depois do Leão)</button>
              <button
                className="sim"
                disabled={!linkReady}
                onClick={() => {
                  const dir = pick(['cima', 'baixo', 'esquerda', 'direita']);
                  for (let i = 0; i < 8; i++) setTimeout(() => sim({ type: 'comment', user: `${fakeUser()}${i}`, text: pick([dir, dir, dir, 'w', 'a', 's', 'd']) }), i * 60);
                }}
              >
                🗳️ Enxame de 8 votos
              </button>
            </div>
          </section>
          <section className="card">
            <h2>Eventos recebidos</h2>
            <div className="log">
              {log.length === 0 && <span className="ign">Nenhum evento ainda.</span>}
              {log.map((l) => (
                <div key={l.id} className={l.ignored ? 'ign' : ''}>{l.text}</div>
              ))}
            </div>
          </section>
          </div>
        </div>
        <aside className={`livepane${tab === 'live' ? ' on' : ''}`} ref={liveRef}>
          {showPreview && (
            overlayUrl ? (
              <div className="preview-wrap" style={{ width: Math.round(previewH * 0.5625), height: previewH }}>
                <iframe title="Pré-visualização da overlay" allow="autoplay; camera; display-capture" src={`${overlayUrl}&fps=60`} style={{ width: Math.round(previewH * 0.5625), height: previewH }} />
              </div>
            ) : (
              <p className="msg">Conecte ao worker (aba 🔌 Conectar) para ver a tela da live aqui.</p>
            )
          )}
          <button type="button" className="big" onClick={() => setMode('edit')}>🎨 Editar a tela</button>
        </aside>
      </div>
      )}
    </main>
  );
}
