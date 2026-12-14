import { resolve } from 'node:path';
import { DEFAULT_WORKER_PORT } from '@startlive/shared';
import { loadAdminToken, deriveOverlayToken } from './auth';
import { startServer } from './server';
import { SettingsStore } from './store';
import { TikTokSource } from './tiktok/connector';

async function main() {
  const port = Number(process.env.PORT) || DEFAULT_WORKER_PORT;
  const dataDir = resolve(process.env.DATA_DIR || './data');
  const { token: adminToken, source: tokenSource } = loadAdminToken(dataDir);
  const store = new SettingsStore(dataDir);
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const server = await startServer({
    port,
    adminToken,
    initialSettings: store.load(),
    saveSettings: (s) => store.save(s),
    allowedOrigins,
    createSource: (handlers) => new TikTokSource(handlers, { eulerApiKey: process.env.EULER_API_KEY?.trim() || undefined }),
  });

  const line = '─'.repeat(64);
  console.log(line);
  console.log(` StartLive worker rodando na porta ${server.port}`);
  console.log(`   health:  http://localhost:${server.port}/health`);
  console.log(`   ws:      ws://localhost:${server.port}/ws`);
  // Token vindo de ADMIN_TOKEN (produção) nunca é impresso, a menos que SHOW_TOKENS=1.
  if (tokenSource !== 'env' || process.env.SHOW_TOKENS === '1') {
    console.log('');
    console.log(' Token de admin (cole no painel):');
    console.log(`   ${adminToken}`);
    console.log(' Painel pronto para abrir (local):');
    console.log(`   http://localhost:3000/?admin=${encodeURIComponent(adminToken)}`);
  } else {
    console.log(' Token de admin: o valor de ADMIN_TOKEN (não é impresso nos logs).');
  }
  if (process.env.SHOW_TOKENS === '1') console.log(` Token da overlay: ${deriveOverlayToken(adminToken)}`);
  console.log(line);

  const shutdown = () => {
    server.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Falha ao iniciar o worker:', err);
  process.exit(1);
});
