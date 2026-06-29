import { Router } from 'express';
import { z } from 'zod';
import { generatePosts } from '../services/contentGenerator.js';

export const generateRouter = Router();

const schema = z.object({
  theme: z.string().min(1),
  platforms: z.array(z.enum(['threads', 'instagram', 'x'])).min(1),
  tone: z.string().optional(),
  context: z.string().optional(),
});

generateRouter.post('/', async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  try {
    const generated = await generatePosts(parsed.data);
    res.json({ generated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
