import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, sanitizeSettings, type GameSettings } from '@startlive/shared';

/** Persistência local mínima (arquivo JSON). Só configurações do jogo — nada de dados de espectadores. */
export class SettingsStore {
  private file: string;

  constructor(private dir: string) {
    this.file = join(dir, 'settings.json');
  }

  load(): GameSettings {
    try {
      return sanitizeSettings(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  save(settings: GameSettings): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(this.file, JSON.stringify(settings, null, 2));
    } catch (err) {
      console.warn('[store] não foi possível salvar as configurações:', (err as Error).message);
    }
  }
}
