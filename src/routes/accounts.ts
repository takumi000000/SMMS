import { Router } from 'express';
import { z } from 'zod';
import { PLATFORMS } from '../config/index.js';
import { listAccounts, upsertAccount, deleteAccount, getAccountByPlatform } from '../db/accounts.js';
import { getAdapter } from '../platforms/index.js';
import { accountsNeedingReauth } from '../services/tokenManager.js';

export const accountsRouter = Router();

/** トークンを隠して返す */
function safe(a: ReturnType<typeof listAccounts>[number]) {
  return {
    id: a.id,
    platform: a.platform,
    username: a.username,
    platform_user_id: a.platform_user_id,
    status: a.status,
    token_expires_at: a.token_expires_at,
    has_token: !!a.access_token,
  };
}

accountsRouter.get('/', (_req, res) => {
  res.json({ accounts: listAccounts().map(safe), reauth: accountsNeedingReauth() });
});

/**
 * 手動連携（テスターモード向け）。
 * Meta/X で取得した長期アクセストークンとユーザーIDを直接登録する。
 */
const manualSchema = z.object({
  platform: z.enum(['threads', 'instagram', 'x']),
  username: z.string().optional(),
  platform_user_id: z.string().min(1),
  access_token: z.string().min(1),
  token_expires_at: z.string().optional(),
});

accountsRouter.post('/manual', (req, res) => {
  const parsed = manualSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const acc = upsertAccount(parsed.data);
  res.json({ account: safe(acc) });
});

/** 接続テスト: レート制限エンドポイントを叩いて疎通確認 */
accountsRouter.post('/:id/test', async (req, res) => {
  const platform = req.query.platform;
  if (!PLATFORMS.includes(platform as never)) {
    res.status(400).json({ error: 'platform required' });
    return;
  }
  const account = getAccountByPlatform(platform as never);
  if (!account) {
    res.status(404).json({ error: 'account not found' });
    return;
  }

  const adapter = getAdapter(account.platform);
  const out: {
    platform: string;
    token?: { ok: boolean; detail: string; username?: string };
    rateLimitOk?: boolean;
    rateLimit?: unknown;
    rateLimitError?: string;
    ok: boolean;
  } = { platform: account.platform, ok: false };

  // ① トークン有効性（最小権限で確認）
  if (adapter.verifyToken) {
    out.token = await adapter.verifyToken(account);
  }
  // ② レート制限/投稿権限の確認（失敗してもトークン診断は返す）
  try {
    out.rateLimit = await adapter.getRateLimit(account);
    out.rateLimitOk = true;
  } catch (err) {
    out.rateLimitOk = false;
    out.rateLimitError = err instanceof Error ? err.message : String(err);
  }
  out.ok = out.token ? out.token.ok : !!out.rateLimitOk;
  res.json(out);
});

accountsRouter.delete('/:id', (req, res) => {
  deleteAccount(Number(req.params.id));
  res.json({ ok: true });
});
