import { Router } from 'express';
import { z } from 'zod';
import { getSetting, setSetting } from '../db/index.js';
import { listReplyLog } from '../services/autoReply.js';

export const settingsRouter = Router();

const KEYS = ['auto_reply_enabled', 'reply_persona', 'reply_knowledge'] as const;

settingsRouter.get('/', (_req, res) => {
  const out: Record<string, string | undefined> = {};
  for (const k of KEYS) out[k] = getSetting(k);
  res.json({ settings: out });
});

const schema = z.object({
  auto_reply_enabled: z.boolean().optional(),
  reply_persona: z.string().optional(),
  reply_knowledge: z.string().optional(),
});

settingsRouter.put('/', (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v === undefined) continue;
    setSetting(k, typeof v === 'boolean' ? String(v) : v);
  }
  res.json({ ok: true });
});

settingsRouter.get('/reply-log', (_req, res) => {
  res.json({ log: listReplyLog() });
});
