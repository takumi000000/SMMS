import { Router } from 'express';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import { getSetting, setSetting } from '../db/index.js';
import { request } from '../utils/http.js';
import { upsertAccount } from '../db/accounts.js';
import { saveState, takeState, hasState } from './oauthState.js';
import { createLogger } from '../utils/logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
/** リポジトリ同梱の gas/Code.gs テンプレートのパス（src/routes から見て ../../gas） */
const GAS_TEMPLATE_PATH = resolve(__dirname, '../../gas/Code.gs');

const log = createLogger('gas-auth');
export const gasAuthRouter = Router();

const THREADS_SCOPES = [
  'threads_basic',
  'threads_content_publish',
  'threads_manage_replies',
  'threads_manage_insights',
].join(',');

/** GAS設定を settings > env の順で解決 */
function gasOauthUrl(): string {
  return (getSetting('gas_oauth_url') || config.gas.oauthUrl || '').replace(/\/$/, '');
}
function gasSharedSecret(): string {
  return getSetting('gas_shared_secret') || config.gas.sharedSecret || '';
}
/** Threads App ID も settings(UI入力) > env の順で解決 */
function threadsAppId(): string {
  return getSetting('threads_app_id') || config.threads.appId || '';
}

// ===== GAS設定の取得/保存 =====

gasAuthRouter.get('/gas-config', (_req, res) => {
  const url = gasOauthUrl();
  const appId = threadsAppId();
  res.json({
    configured: !!url,
    oauthUrl: url,
    secretPresent: !!gasSharedSecret(),
    threadsAppIdPresent: !!appId,
    threadsAppId: appId, // App IDは機密ではないのでフォーム補完用に返す
  });
});

// ===== GASコードの自動生成（設定値を埋め込んでダウンロード可能に） =====

const genSchema = z.object({
  appId: z.string().min(1).optional(),
  appSecret: z.string().min(1),
});

function gsEscape(v: string): string {
  return v.replace(/['\\]/g, '\\$&');
}

/**
 * gas/Code.gs テンプレートの CONFIG に App ID/Secret/共有シークレットを埋め込んで返す。
 * 共有シークレットは自動生成し、ローカル設定にも保存する（コピペ往復を不要にする）。
 */
gasAuthRouter.post('/gas/generate', (req, res) => {
  const parsed = genSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'appSecret は必須です' });
    return;
  }
  const appId = (parsed.data.appId || threadsAppId()).trim();
  if (!appId) {
    res.status(400).json({ error: 'App ID が未指定です（入力欄に設定）' });
    return;
  }

  // App IDをDBに保存（以後のログイン等でも使えるようにする）
  setSetting('threads_app_id', appId);
  // 共有シークレットを自動生成し、アプリ側にも保存（GASとローカルで自動一致）
  const sharedSecret = randomBytes(24).toString('hex');
  setSetting('gas_shared_secret', sharedSecret);

  let code: string;
  try {
    code = readFileSync(GAS_TEMPLATE_PATH, 'utf8');
  } catch (err) {
    res.status(500).json({ error: `テンプレート読込失敗: ${err instanceof Error ? err.message : err}` });
    return;
  }

  code = code
    .replace(/THREADS_APP_ID:\s*'[^']*'/, `THREADS_APP_ID: '${gsEscape(appId)}'`)
    .replace(/THREADS_APP_SECRET:\s*'[^']*'/, `THREADS_APP_SECRET: '${gsEscape(parsed.data.appSecret.trim())}'`)
    .replace(/SHARED_SECRET:\s*'[^']*'/, `SHARED_SECRET: '${gsEscape(sharedSecret)}'`);

  log.info('GASコードを生成（共有シークレット自動保存）');
  res.json({ code, sharedSecret, appId });
});

const configSchema = z.object({
  oauthUrl: z.string().url().optional(),
  sharedSecret: z.string().optional(),
  threadsAppId: z.string().optional(),
});

gasAuthRouter.put('/gas-config', (req, res) => {
  const parsed = configSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  if (parsed.data.oauthUrl !== undefined) setSetting('gas_oauth_url', parsed.data.oauthUrl.replace(/\/$/, ''));
  if (parsed.data.sharedSecret) setSetting('gas_shared_secret', parsed.data.sharedSecret);
  if (parsed.data.threadsAppId) setSetting('threads_app_id', parsed.data.threadsAppId.trim());
  res.json({ ok: true });
});

// ===== GAS経由 Threads OAuth 開始 =====

/**
 * Threads認可URL（redirect_uri = GAS Web App）を生成して返す。
 * フロントはこのURLを新規タブで開き、stateでpollする。
 */
gasAuthRouter.get('/threads/gas/start', (_req, res) => {
  const oauthUrl = gasOauthUrl();
  const appId = threadsAppId();
  const missing: string[] = [];
  if (!appId) missing.push('Threads App ID（①の入力欄に入れて「生成してDL」か「保存」）');
  if (!oauthUrl) missing.push('GASのデプロイURL（②で保存）');
  if (missing.length > 0) {
    res.status(400).json({ error: `未設定: ${missing.join(' / ')}` });
    return;
  }

  const state = saveState('threads_gas');
  const url = new URL('https://threads.net/oauth/authorize');
  url.searchParams.set('client_id', appId);
  url.searchParams.set('redirect_uri', oauthUrl); // GASの/exec URL（Metaにも同じものを登録）
  url.searchParams.set('scope', THREADS_SCOPES);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  res.json({ authorizeUrl: url.toString(), state });
});

// ===== ポーリング: GASからトークンを取り込んでアカウント登録 =====

interface GasClaimResponse {
  pending?: boolean;
  access_token?: string;
  expires_in?: number;
  user_id?: string;
  username?: string;
  error?: string;
}

gasAuthRouter.get('/threads/gas/poll', async (req, res) => {
  const state = String(req.query.state ?? '');
  if (!state || !hasState(state)) {
    res.status(400).json({ error: '不正なstateです（連携をやり直してください）' });
    return;
  }
  const oauthUrl = gasOauthUrl();
  const secret = gasSharedSecret();
  if (!oauthUrl) {
    res.status(400).json({ error: 'GASのURLが未設定です' });
    return;
  }

  try {
    const claim = await request<GasClaimResponse>(oauthUrl, {
      query: { action: 'claim', state, secret },
    });

    if (claim.error) {
      res.status(502).json({ error: `GASエラー: ${claim.error}` });
      return;
    }
    if (!claim.access_token) {
      res.json({ pending: true }); // まだ認可が完了していない
      return;
    }

    // トークン取得成功 → アカウント登録
    const account = upsertAccount({
      platform: 'threads',
      username: claim.username,
      platform_user_id: claim.user_id,
      access_token: claim.access_token,
      token_expires_at: claim.expires_in
        ? new Date(Date.now() + claim.expires_in * 1000).toISOString()
        : null,
      scopes: THREADS_SCOPES,
    });
    takeState(state); // 使い終わったstateを掃除
    log.info(`GAS経由でThreads連携完了 user=${claim.username ?? claim.user_id}`);
    res.json({ connected: true, account: { id: account.id, username: account.username } });
  } catch (err) {
    res.status(502).json({ error: `GASへの問い合わせ失敗: ${err instanceof Error ? err.message : String(err)}` });
  }
});
