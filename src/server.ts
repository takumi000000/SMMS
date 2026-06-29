import express from 'express';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, checkConfigWarnings, PLATFORM_SPECS } from './config/index.js';
import { db } from './db/index.js';
import { startScheduler } from './services/scheduler.js';
import { createLogger } from './utils/logger.js';

import { accountsRouter } from './routes/accounts.js';
import { authRouter } from './routes/auth.js';
import { gasAuthRouter } from './routes/gasAuth.js';
import { postsRouter } from './routes/posts.js';
import { generateRouter } from './routes/generate.js';
import { analyticsRouter } from './routes/analytics.js';
import { settingsRouter } from './routes/settings.js';
import { aiRouter } from './routes/ai.js';
import { setupRouter } from './routes/setup.js';
import { tunnelRouter } from './routes/tunnel.js';
import { guideRouter } from './routes/guide.js';
import { publicBaseUrl } from './services/publicUrl.js';
import { webhookRouter } from './webhooks/meta.js';

const log = createLogger('server');
const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();

// Webhookは生ボディが必要なのでJSONパーサより前にマウント
app.use('/webhooks', webhookRouter);

app.use(express.json({ limit: '2mb' }));

// ヘルスチェック & メタ情報
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    warnings: checkConfigWarnings(),
    platforms: PLATFORM_SPECS,
    publicBaseUrl: publicBaseUrl(),
  });
});

app.use('/api/accounts', accountsRouter);
app.use('/auth', authRouter);
app.use('/api/auth', gasAuthRouter);
app.use('/api/posts', postsRouter);
app.use('/api/generate', generateRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/setup', setupRouter);
app.use('/api/tunnel', tunnelRouter);
app.use('/guide', guideRouter);

// ダッシュボード（静的）
app.use(express.static(resolve(__dirname, '../web')));
// 手順書などのドキュメントを閲覧可能に
app.use('/docs', express.static(resolve(__dirname, '../docs')));

db(); // スキーマ適用
startScheduler();

app.listen(config.port, () => {
  log.info(`SNS Marketing System 起動: ${config.publicBaseUrl} (port ${config.port})`);
  const warnings = checkConfigWarnings();
  if (warnings.length) {
    log.warn('設定の警告:');
    for (const w of warnings) log.warn(`  - ${w}`);
  }
});
