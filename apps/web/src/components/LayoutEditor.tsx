'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CANVAS_H,
  CANVAS_W,
  ELEMENT_IDS,
  ELEMENT_META,
  GIFTS,
  LAYOUT_PRESETS,
  MAX_CUSTOM,
  defaultLayout,
  newCustom,
  type CustomElement,
  type CustomKind,
  type ElementId,
  type GameSettings,
  type Layout,
  type LayoutElement,
} from '@startlive/shared';
import { OverlayRenderer } from '@/game/renderer';
import { GameSession } from '@/game/session';

/** Chave de seleção: id de elemento padrão ou "custom:<id>". */
type Sel = ElementId | `custom:${string}`;

const isCustom = (k: Sel): k is `custom:${string}` => k.startsWith('custom:');

function getEl(l: Layout, k: Sel): LayoutElement | CustomElement | null {
  if (isCustom(k)) return l.custom.find((c) => `custom:${c.id}` === k) ?? null;
  return l.elements[k];
}

function patchEl(l: Layout, k: Sel, p: Partial<CustomElement>): Layout {
  if (isCustom(k)) return { ...l, custom: l.custom.map((c) => (`custom:${c.id}` === k ? { ...c, ...p } : c)) };
  return { ...l, elements: { ...l.elements, [k]: { ...l.elements[k], ...p } } };
}

function labelOf(l: Layout, k: Sel): string {
  if (!isCustom(k)) return ELEMENT_META[k].label;
  const c = getEl(l, k) as CustomElement | null;
  if (!c) return '?';
  return c.kind === 'text' ? `Texto: ${c.text.slice(0, 18) || '(vazio)'}` : c.kind === 'image' ? 'Imagem extra' : 'Caixa extra';
}

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

interface Props {
  layout: Layout;
  settings: GameSettings;
  /** Altura em pixels do palco (largura = 9/16). */
  height: number;
  onChange: (l: Layout) => void;
  onClose: () => void;
}

/** Editor visual da tela da live: arrastar, redimensionar e estilizar cada elemento, tipo um mini Canva. */
export function LayoutEditor({ layout, settings, height, onChange, onClose }: Props) {
  const width = Math.round(height * 0.5625);
  const k = width / CANVAS_W;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<GameSession | null>(null);
  const rendererRef = useRef<OverlayRenderer | null>(null);
  const [sel, setSel] = useState<Sel>('board');
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [giftId, setGiftId] = useState(GIFTS[3]!.id);

  /* ---- jogo local de demonstração (só para ver o resultado enquanto edita) ---- */
  useEffect(() => {
    const canvas = canvasRef.current!;
    const session = new GameSession(settings);
    sessionRef.current = session;
    const renderer = new OverlayRenderer(canvas, Math.min(1, Math.max(0.35, (width * (window.devicePixelRatio || 1)) / CANVAS_W)));
    rendererRef.current = renderer;
    const names = ['lucas_br', 'mari.gamer', 'joaozin', 'bia_live'];
    session.handleEvent({ type: 'follow', user: names[0]! });
    GIFTS.slice(0, 4).forEach((g, i) =>
      session.handleEvent({ type: 'gift', user: names[i % names.length]!, giftName: g.names[0]!, coins: g.coins, count: 1, giftId: g.id, effect: g.effect }),
    );
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < 50) return; // ~20 quadros/s: o editor não precisa de mais
      const dt = now - last;
      last = now;
      session.update(dt, now);
      renderer.render(session);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sessionRef.current?.applySettings(settings);
  }, [settings]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas && rendererRef.current) rendererRef.current.setScale(Math.min(1, Math.max(0.35, (width * (window.devicePixelRatio || 1)) / CANVAS_W)));
  }, [width]);

  const testGift = (id = giftId) => {
    const g = GIFTS.find((x) => x.id === id);
    if (!g) return;
    sessionRef.current?.handleEvent({ type: 'gift', user: 'lucas_br', giftName: g.names[0]!, coins: g.coins, count: 1, giftId: g.id, effect: g.effect });
  };

  /* ---- arrastar / redimensionar ---- */
  const drag = useRef<{ key: Sel; mode: Handle; sx: number; sy: number; o: LayoutElement } | null>(null);
  const raf = useRef(0);

  const startDrag = (e: React.PointerEvent, key: Sel, mode: Handle) => {
    e.preventDefault();
    e.stopPropagation();
    const o = getEl(layoutRef.current, key);
    if (!o) return;
    setSel(key);
    drag.current = { key, mode, sx: e.clientX, sy: e.clientY, o: { ...o } };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.sx) / k;
    const dy = (e.clientY - d.sy) / k;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      let { x, y, w, h } = d.o;
      if (d.mode === 'move') {
        x += dx;
        y += dy;
      } else {
        if (d.mode === 'nw' || d.mode === 'sw') {
          x += dx;
          w -= dx;
        } else w += dx;
        if (d.mode === 'nw' || d.mode === 'ne') {
          y += dy;
          h -= dy;
        } else h += dy;
      }
      w = Math.max(24, w);
      h = Math.max(24, h);
      // ímã: encosta no centro e nas bordas da tela
      const snap = (v: number, target: number) => (Math.abs(v - target) < 10 ? target : v);
      if (d.mode === 'move') {
        x = snap(x + w / 2, CANVAS_W / 2) - w / 2;
        x = snap(x, 0);
        x = snap(x + w, CANVAS_W) - w;
      }
      onChange(patchEl(layoutRef.current, d.key, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }));
    });
  };
  const endDrag = () => {
    drag.current = null;
  };

  /* ---- ações ---- */
  const upd = (p: Partial<CustomElement>) => onChange(patchEl(layout, sel, p));
  const selected = getEl(layout, sel);
  const custom = isCustom(sel) ? (selected as CustomElement | null) : null;
  const meta = isCustom(sel) ? null : ELEMENT_META[sel as ElementId];

  const add = (kind: CustomKind) => {
    if (layout.custom.length >= MAX_CUSTOM) return;
    const c = newCustom(kind, layout.custom);
    onChange({ ...layout, custom: [...layout.custom, c] });
    setSel(`custom:${c.id}`);
  };
  const remove = () => {
    if (!custom) return;
    onChange({ ...layout, custom: layout.custom.filter((c) => c.id !== custom.id) });
    setSel('board');
  };
  const reorder = (dir: -1 | 1) => {
    if (!custom) return;
    const i = layout.custom.findIndex((c) => c.id === custom.id);
    const j = i + dir;
    if (j < 0 || j >= layout.custom.length) return;
    const arr = [...layout.custom];
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
    onChange({ ...layout, custom: arr });
  };
  const duplicate = () => {
    if (!custom || layout.custom.length >= MAX_CUSTOM) return;
    const c = { ...newCustom(custom.kind, layout.custom), ...custom, id: newCustom(custom.kind, layout.custom).id, x: custom.x + 30, y: custom.y + 30 };
    onChange({ ...layout, custom: [...layout.custom, c] });
    setSel(`custom:${c.id}`);
  };

  const keys: Sel[] = useMemo(() => [...ELEMENT_IDS, ...layout.custom.map((c) => `custom:${c.id}` as Sel)], [layout.custom]);
  const num = (label: string, field: 'x' | 'y' | 'w' | 'h') => (
    <label className="ed-num">
      <span>{label}</span>
      <input type="number" value={selected ? Math.round(selected[field]) : 0} onChange={(e) => upd({ [field]: Number(e.target.value) } as Partial<CustomElement>)} />
    </label>
  );

  const colorField = (label: string, field: 'bg' | 'border' | 'color') => (
    <label className="ed-color">
      <span>{label}</span>
      <input type="color" value={selected ? selected[field] : '#ffffff'} onChange={(e) => upd({ [field]: e.target.value } as Partial<CustomElement>)} />
    </label>
  );
  const range = (label: string, field: 'opacity' | 'bgAlpha' | 'borderWidth' | 'radius' | 'fontScale', min: number, max: number, step: number) => (
    <label className="ed-range">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={selected ? selected[field] : 0} onChange={(e) => upd({ [field]: Number(e.target.value) } as Partial<CustomElement>)} />
    </label>
  );
  const showBox = custom ? true : meta?.box;
  const showText = custom ? custom.kind === 'text' : meta?.text;

  return (
    <div className="ed-layout">
      <div className="col">
        <button type="button" className="big" onClick={onClose}>← Voltar ao painel</button>
      <section className="card">
        <h2>Elementos da tela</h2>
        <div className="ed-layers">
          {keys.map((key) => {
            const e = getEl(layout, key);
            if (!e) return null;
            return (
              <button key={key} type="button" className={`ed-layer${key === sel ? ' on' : ''}${e.visible ? '' : ' off'}`} onClick={() => setSel(key)}>
                {e.visible ? '👁' : '🚫'} {labelOf(layout, key)}
              </button>
            );
          })}
        </div>
        <div className="ed-add">
          <button type="button" className="sim" onClick={() => add('text')} disabled={layout.custom.length >= MAX_CUSTOM}>＋ Texto</button>
          <button type="button" className="sim" onClick={() => add('image')} disabled={layout.custom.length >= MAX_CUSTOM}>＋ Imagem</button>
          <button type="button" className="sim" onClick={() => add('box')} disabled={layout.custom.length >= MAX_CUSTOM}>＋ Caixa</button>
        </div>
      </section>

      {selected && (
        <section className="card">
          <h2>Editando: {labelOf(layout, sel)}</h2>
          <div className="ed-grid">
            {num('X', 'x')}
            {num('Y', 'y')}
            {num('Largura', 'w')}
            {num('Altura', 'h')}
          </div>
          <div className="ed-actions">
            {!(meta && !meta.hideable) && (
              <button type="button" className="sim" onClick={() => upd({ visible: !selected.visible })}>{selected.visible ? '🚫 Esconder' : '👁 Mostrar'}</button>
            )}
            <button type="button" className="sim" onClick={() => upd({ x: Math.round((CANVAS_W - selected.w) / 2) })}>↔ Centralizar</button>
            {custom && <button type="button" className="sim" onClick={() => reorder(1)}>⬆ Pra frente</button>}
            {custom && <button type="button" className="sim" onClick={() => reorder(-1)}>⬇ Pra trás</button>}
            {custom && <button type="button" className="sim" onClick={duplicate}>⧉ Duplicar</button>}
            {custom && <button type="button" className="sim danger" onClick={remove}>🗑 Apagar</button>}
          </div>
          {range('Transparência (opacidade)', 'opacity', 0, 1, 0.05)}

          {meta?.textLabel && (
            <label className="ed-text">
              <span>{meta.textLabel}</span>
              <input type="text" maxLength={80} value={selected.text} placeholder="(padrão)" onChange={(e) => upd({ text: e.target.value })} />
            </label>
          )}
          {custom?.kind === 'text' && (
            <>
              <label className="ed-text">
                <span>Texto</span>
                <input type="text" maxLength={80} value={custom.text} onChange={(e) => upd({ text: e.target.value })} />
              </label>
              <div className="ed-actions">
                <button type="button" className={`sim${custom.bold ? ' on' : ''}`} onClick={() => upd({ bold: !custom.bold })}><b>N</b> Negrito</button>
                {(['left', 'center', 'right'] as const).map((a) => (
                  <button key={a} type="button" className={`sim${custom.align === a ? ' on' : ''}`} onClick={() => upd({ align: a })}>{a === 'left' ? '⇤' : a === 'right' ? '⇥' : '↔'}</button>
                ))}
              </div>
            </>
          )}
          {custom?.kind === 'image' && (
            <label className="ed-text">
              <span>Link da imagem (https://… ou escolha uma)</span>
              <input type="text" list="ed-imgs" value={custom.src} placeholder="https://…/imagem.png" onChange={(e) => upd({ src: e.target.value })} />
              <datalist id="ed-imgs">
                {GIFTS.map((g) => (
                  <option key={g.id} value={g.image}>{g.label}</option>
                ))}
              </datalist>
            </label>
          )}
          {showText && colorField('Cor do texto', 'color')}
          {showText && range('Tamanho da letra', 'fontScale', 0.4, 3, 0.05)}
          {meta?.cols && range('Colunas dos presentes', 'cols' as 'radius', 1, 11, 1)}
          {showBox && (
            <>
              {colorField('Cor do fundo', 'bg')}
              {range('Fundo (transparência)', 'bgAlpha', 0, 1, 0.05)}
              {sel !== 'gifts' && colorField('Cor da borda', 'border')}
              {range('Espessura da borda', 'borderWidth', 0, 16, 1)}
              {range('Cantos arredondados', 'radius', 0, 120, 2)}
            </>
          )}
        </section>
      )}

      <section className="card">
        <h2>Fundo e modelos</h2>
        <label className="ed-text">
          <span>Imagem de fundo (link https://…, opcional)</span>
          <input type="text" value={layout.bgImage} placeholder="https://…/fundo.jpg" onChange={(e) => onChange({ ...layout, bgImage: e.target.value })} />
        </label>
        <label className="ed-range">
          <span>Visibilidade do fundo</span>
          <input type="range" min={0} max={1} step={0.05} value={layout.bgImageOpacity} onChange={(e) => onChange({ ...layout, bgImageOpacity: Number(e.target.value) })} />
        </label>
        <div className="ed-actions">
          {Object.entries(LAYOUT_PRESETS).map(([id, p]) => (
            <button key={id} type="button" className="sim" onClick={() => onChange({ ...p.make(), custom: layout.custom, bgImage: layout.bgImage, bgImageOpacity: layout.bgImageOpacity })}>
              {p.label}
            </button>
          ))}
        </div>
        <button type="button" className="sim" style={{ marginTop: 10 }} onClick={() => onChange(defaultLayout())}>↩ Voltar à tela padrão</button>
      </section>
      </div>
      <section className="card ed-sticky">
      <h2>🎨 Editor da tela</h2>
      <div className="ed-top">
        <span className="hint">Toque num elemento para selecionar · arraste para mover · puxe os cantos para o tamanho.</span>
      </div>
      <div
        className="ed-stage"
        style={{ width, height }}
        onPointerMove={onMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerDown={() => setSel('board')}
      >
        <canvas ref={canvasRef} style={{ width, height }} />
        {keys.map((key) => {
          const e = getEl(layout, key);
          if (!e || !e.visible) return null;
          const on = key === sel;
          return (
            <div
              key={key}
              className={`ed-box${on ? ' on' : ''}`}
              style={{ left: e.x * k, top: e.y * k, width: e.w * k, height: e.h * k }}
              onPointerDown={(ev) => startDrag(ev, key, 'move')}
              title={labelOf(layout, key)}
            >
              {on && (
                <>
                  <span className="ed-tag">{labelOf(layout, key)}</span>
                  {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
                    <i key={h} className={`ed-h ${h}`} onPointerDown={(ev) => startDrag(ev, key, h)} />
                  ))}
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="ed-test">
        <select value={giftId} onChange={(e) => setGiftId(e.target.value)}>
          {GIFTS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label} ({g.coins})
            </option>
          ))}
        </select>
        <button type="button" className="sim" onClick={() => testGift()}>🎁 Testar alerta</button>
      </div>
      </section>
    </div>
  );
}
