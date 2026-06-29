import { Router } from 'express';
import { z } from 'zod';
import { setSetting } from '../db/index.js';
import { providerStatus } from '../services/aiProvider.js';

export const aiRouter = Router();

/** 現在のAIプロバイダと各バックエンドの利用可否 */
aiRouter.get('/status', async (_req, res) => {
  try {
    res.json(await providerStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const schema = z.object({ provider: z.enum(['anthropic', 'codex']) });

/** AIプロバイダの切り替え */
aiRouter.put('/provider', (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  setSetting('ai_provider', parsed.data.provider);
  res.json({ ok: true, provider: parsed.data.provider });
});
