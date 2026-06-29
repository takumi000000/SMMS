import { Router } from 'express';
import { z } from 'zod';
import { tunnelStatus, startTunnel, stopTunnel, saveAuthtoken } from '../services/tunnel.js';

export const tunnelRouter = Router();

tunnelRouter.get('/', (_req, res) => {
  res.json(tunnelStatus());
});

const tokenSchema = z.object({ authtoken: z.string().min(1) });

/** authtoken の保存 */
tunnelRouter.put('/authtoken', (req, res) => {
  const parsed = tokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'authtoken が必要です' });
    return;
  }
  saveAuthtoken(parsed.data.authtoken);
  res.json({ ok: true });
});

const startSchema = z.object({ authtoken: z.string().optional(), domain: z.string().optional() });

tunnelRouter.post('/start', async (req, res) => {
  const parsed = startSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  try {
    const status = await startTunnel(parsed.data);
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

tunnelRouter.post('/stop', async (_req, res) => {
  try {
    res.json(await stopTunnel());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
