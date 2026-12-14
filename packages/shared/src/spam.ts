import { normalizeText } from './commands';

export interface SpamGuardOptions {
  /** Máximo de comentários aceitos por usuário dentro de 1 segundo. */
  maxPerSecond?: number;
  /** Comentário idêntico do mesmo usuário dentro dessa janela é ignorado (rajada). */
  repeatWindowMs?: number;
  now?: () => number;
}

interface UserState {
  times: number[];
  lastText: string;
  lastAt: number;
}

/** Proteção simples contra spam por usuário. Só guarda o nome exibido e timestamps, em memória. */
export class SpamGuard {
  private users = new Map<string, UserState>();
  private readonly maxPerSecond: number;
  private readonly repeatWindowMs: number;
  private readonly now: () => number;

  constructor(opts: SpamGuardOptions = {}) {
    this.maxPerSecond = opts.maxPerSecond ?? 2;
    this.repeatWindowMs = opts.repeatWindowMs ?? 800;
    this.now = opts.now ?? Date.now;
  }

  /** Retorna true se o comentário deve ser processado. */
  allow(user: string, text: string): boolean {
    const now = this.now();
    const key = user.toLowerCase();
    let st = this.users.get(key);
    if (!st) {
      st = { times: [], lastText: '', lastAt: -Infinity };
      this.users.set(key, st);
      if (this.users.size > 5000) this.prune(now);
    }

    const norm = normalizeText(text);
    if (norm === st.lastText && now - st.lastAt < this.repeatWindowMs) {
      st.lastAt = now; // rajada contínua continua sendo ignorada
      return false;
    }

    st.times = st.times.filter((t) => now - t < 1000);
    if (st.times.length >= this.maxPerSecond) return false;

    st.times.push(now);
    st.lastText = norm;
    st.lastAt = now;
    return true;
  }

  reset(): void {
    this.users.clear();
  }

  private prune(now: number): void {
    for (const [k, v] of this.users) {
      if (now - v.lastAt > 10_000) this.users.delete(k);
    }
  }
}
