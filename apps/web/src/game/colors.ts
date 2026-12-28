export function hexRgb(h: string): [number, number, number] {
  if (!h.startsWith('#')) {
    const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(h);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  return [parseInt(h.slice(1, 3), 16) || 0, parseInt(h.slice(3, 5), 16) || 0, parseInt(h.slice(5, 7), 16) || 0];
}
export function rgba(h: string, a: number): string {
  const c = hexRgb(h);
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}
export function mix(a: string, b: string, t: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i]! - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
