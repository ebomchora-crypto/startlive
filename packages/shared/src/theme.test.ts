import { describe, expect, it } from 'vitest';
import { sanitizeSettings } from './config';
import { DEFAULT_THEME, sanitizeTheme } from './theme';

describe('tema', () => {
  it('aceita cores válidas e rejeita lixo', () => {
    const t = sanitizeTheme({ snakeColor: '#FF0000', appleColor: 'red', snakeStyle: 'neon', title: 'Oi\n'.repeat(30) });
    expect(t.snakeColor).toBe('#ff0000');
    expect(t.appleColor).toBe(DEFAULT_THEME.appleColor);
    expect(t.snakeStyle).toBe('neon');
    expect(t.title.length).toBeLessThanOrEqual(30);
    expect(sanitizeTheme({ snakeStyle: 'x' }).snakeStyle).toBe('smooth');
  });
  it('settings antigas sem tema recebem o padrão', () => {
    expect(sanitizeSettings({ speed: 5 }).theme).toEqual(DEFAULT_THEME);
  });
});
