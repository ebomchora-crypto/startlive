import { describe, expect, it } from 'vitest';
import { CANVAS_H, CANVAS_W, defaultLayout } from './layout';
import { VIDEO_MODE_IDS, applyVideoMode, parseVideoSource } from './video';

const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('modos de vídeo', () => {
  for (const m of VIDEO_MODE_IDS) {
    it(`${m}: vídeo dentro da tela`, () => {
      const { rect } = applyVideoMode(defaultLayout(), m);
      expect(rect).not.toBeNull();
      expect(rect!.x).toBeGreaterThanOrEqual(0);
      expect(rect!.y).toBeGreaterThanOrEqual(0);
      expect(rect!.x + rect!.w).toBeLessThanOrEqual(CANVAS_W);
      expect(rect!.y + rect!.h).toBeLessThanOrEqual(CANVAS_H);
    });
    if (m !== 'livre')
      it(`${m}: vídeo não cobre tabuleiro nem presentes`, () => {
        const { layout, rect } = applyVideoMode(defaultLayout(), m);
        expect(overlap(rect!, layout.elements.board)).toBe(false);
        expect(overlap(rect!, layout.elements.gifts)).toBe(false);
        for (const id of ['statPoints', 'statSize', 'statRecord', 'statTime'] as const) expect(overlap(rect!, layout.elements[id])).toBe(false);
      });
  }
  it('sem modo não muda nada', () => {
    const l = defaultLayout();
    expect(applyVideoMode(l, null)).toEqual({ layout: l, rect: null });
  });
});

describe('fonte do vídeo', () => {
  it('entende YouTube, mp4, câmera e tela', () => {
    expect(parseVideoSource('https://www.youtube.com/watch?v=abc123_-XYZ')).toMatchObject({ kind: 'youtube', id: 'abc123_-XYZ' });
    expect(parseVideoSource('https://youtu.be/abc123')).toMatchObject({ kind: 'youtube', id: 'abc123' });
    expect(parseVideoSource('https://site.com/v.mp4')).toEqual({ kind: 'file', url: 'https://site.com/v.mp4' });
    expect(parseVideoSource('cam')).toEqual({ kind: 'camera' });
    expect(parseVideoSource('tela')).toEqual({ kind: 'screen' });
    expect(parseVideoSource('arquivo')).toEqual({ kind: 'local' });
  });
  it('recusa javascript:, http e lixo', () => {
    expect(parseVideoSource('javascript:alert(1)')).toBeNull();
    expect(parseVideoSource('http://site.com/v.mp4')).toBeNull();
    expect(parseVideoSource('')).toBeNull();
  });
});
