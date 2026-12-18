import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, sanitizeSettings } from './config';
import { LAYOUT_PRESETS, MAX_CUSTOM, defaultLayout, newCustom, safeImageSrc, sanitizeLayout } from './layout';

describe('layout da tela', () => {
  it('lixo vira o layout padrão', () => {
    expect(sanitizeLayout(null)).toEqual(defaultLayout());
    expect(sanitizeLayout('x')).toEqual(defaultLayout());
    expect(sanitizeSettings({}).layout).toEqual(defaultLayout());
  });

  it('limita posições, tamanhos, cores e textos', () => {
    const l = sanitizeLayout({ elements: { title: { x: 99999, y: -99999, w: 1, h: 99999, color: 'red', text: 'a'.repeat(500), opacity: 7 } } });
    const t = l.elements.title;
    expect(t.x).toBeLessThanOrEqual(1480);
    expect(t.y).toBeGreaterThanOrEqual(-400);
    expect(t.w).toBeGreaterThanOrEqual(16);
    expect(t.h).toBeLessThanOrEqual(2320);
    expect(t.color).toBe(defaultLayout().elements.title.color);
    expect(t.text.length).toBe(80);
    expect(t.opacity).toBe(1);
  });

  it('o tabuleiro nunca some', () => {
    const l = sanitizeLayout({ elements: { board: { visible: false } } });
    expect(l.elements.board.visible).toBe(true);
  });

  it('imagens: só https ou caminho do próprio site', () => {
    expect(safeImageSrc('https://i.imgur.com/a.png')).toBe('https://i.imgur.com/a.png');
    expect(safeImageSrc('/gifts/lion.png')).toBe('/gifts/lion.png');
    expect(safeImageSrc('javascript:alert(1)')).toBe('');
    expect(safeImageSrc('data:image/png;base64,AAAA')).toBe('');
    expect(safeImageSrc('http://x.com/a.png')).toBe('');
    expect(safeImageSrc('//evil.com/a.png')).toBe('');
    expect(safeImageSrc('/../etc/passwd')).toBe('');
  });

  it('elementos extras: limite, ids únicos e tipos válidos', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: 'dup', kind: i % 2 ? 'image' : 'zzz', src: 'https://a.com/x.png' }));
    const l = sanitizeLayout({ custom: many });
    expect(l.custom.length).toBeLessThanOrEqual(MAX_CUSTOM);
    expect(new Set(l.custom.map((c) => c.id)).size).toBe(l.custom.length);
    const c = newCustom('image', []);
    expect(sanitizeLayout({ custom: [c] }).custom[0]!.kind).toBe('image');
  });

  it('estilos prontos são válidos e estáveis', () => {
    for (const p of Object.values(LAYOUT_PRESETS)) {
      const l = p.make();
      expect(sanitizeLayout(l)).toEqual(l);
    }
    expect(DEFAULT_SETTINGS.layout.elements.gifts.cols).toBe(6);
  });
});
