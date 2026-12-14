import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Token do admin: variável de ambiente ADMIN_TOKEN ou um token aleatório salvo em data/secret.json. */
export function loadAdminToken(dataDir: string): { token: string; source: 'env' | 'file' | 'generated' } {
  const fromEnv = process.env.ADMIN_TOKEN?.trim();
  if (fromEnv) {
    if (fromEnv.length < 12) {
      throw new Error('ADMIN_TOKEN muito curto: use pelo menos 12 caracteres (de preferência 32+).');
    }
    return { token: fromEnv, source: 'env' };
  }
  const file = join(dataDir, 'secret.json');
  try {
    if (existsSync(file)) {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { adminToken?: string };
      if (saved.adminToken && saved.adminToken.length >= 12) return { token: saved.adminToken, source: 'file' };
    }
  } catch {
    /* gera um novo abaixo */
  }
  const token = randomBytes(24).toString('base64url');
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, JSON.stringify({ adminToken: token }), { mode: 0o600 });
  } catch (err) {
    console.warn('[auth] não foi possível salvar o token gerado; ele mudará a cada reinício.', err);
  }
  return { token, source: 'generated' };
}

/**
 * Token da overlay derivado do token do admin (HMAC). Assim o link do OBS
 * só consegue *assistir* o jogo e nunca comandar o worker; trocar o ADMIN_TOKEN invalida o link.
 */
export function deriveOverlayToken(adminToken: string): string {
  return createHmac('sha256', adminToken).update('startlive-overlay-v1').digest('base64url').slice(0, 32);
}
