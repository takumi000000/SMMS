import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { config } from '../config/index.js';
import { request } from '../utils/http.js';
import { upsertAccount } from '../db/accounts.js';
import { publicBaseUrl } from '../services/publicUrl.js';
import { saveState, takeState } from './oauthState.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('auth');
export const authRouter = Router();

const THREADS_SCOPES = [
  'threads_basic',
  'threads_content_publish',
  'threads_manage_replies',
  'threads_manage_insights',
].join(',');

const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access'].join(' ');

/** 未設定時に表示する日本語セットアップ案内ページ */
function setupGuideHtml(platform: 'Threads', redirectUri: string, missing: string[]): string {
  const httpsWarn = !/^https:\/\//i.test(redirectUri) || /localhost|127\.0\.0\.1/i.test(redirectUri);
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<title>${platform} OAuth セットアップ</title>
<style>body{font-family:-apple-system,'Segoe UI','Hiragino Sans',sans-serif;max-width:680px;margin:40px auto;padding:0 20px;line-height:1.8;color:#1d1d1f;background:#fbfbfd}
h1{font-size:22px}code{background:#f0f0f3;padding:2px 7px;border-radius:6px;font-size:13px;word-break:break-all}
.warn{background:#fff4e5;border:1px solid #ffd28a;border-radius:10px;padding:12px 16px;margin:16px 0}
.err{color:#d70015;font-weight:600}ol{padding-left:22px}a.btn{display:inline-block;background:#0071e3;color:#fff;padding:10px 18px;border-radius:980px;text-decoration:none;margin-top:18px}
.box{background:#fff;border:1px solid #0000001a;border-radius:14px;padding:18px 22px;margin:16px 0}</style></head><body>
<h1>${platform} OAuth セットアップが必要です</h1>
<p class="err">未設定: ${missing.join(' / ')}</p>
<div class="box">
<b>① Meta開発者アプリを作成</b>
<ol><li><a href="https://developers.facebook.com/" target="_blank">developers.facebook.com</a> でアプリを作成し、ユースケースに「Threads API」を追加</li>
<li>自分のThreadsアカウントを「Threadsテスター」に追加して承認</li>
<li>アプリ設定から <b>Threads App ID</b> と <b>Threads App Secret</b> を取得</li></ol>
</div>
<div class="box">
<b>② リダイレクトURIを登録</b>
<p>アプリのOAuth設定の「リダイレクトコールバックURL」に、以下を<b>完全一致</b>で登録:</p>
<p><code>${redirectUri}</code></p>
${httpsWarn ? '<div class="warn">⚠️ ThreadsはコールバックURLが<b>HTTPS必須</b>です。localhostは使えません。<br><b>ダッシュボードの「連携」タブ →「ngrokトンネル」</b>から起動すると、公開HTTPS URLが自動で割り当てられます（そのURL＋<code>/auth/threads/callback</code>をMetaに登録）。</div>' : ''}
</div>
<div class="box">
<b>③ .env に設定して再起動</b>
<p><code>THREADS_APP_ID</code> / <code>THREADS_APP_SECRET</code> / <code>PUBLIC_BASE_URL</code>（公開HTTPS URL）を設定し、サーバーを再起動。</p>
</div>
<a class="btn" href="/?tab=accounts">ダッシュボードに戻る</a>
</body></html>`;
}

// ===================== Threads OAuth =====================

authRouter.get('/threads/start', (_req, res) => {
  const redirectUri = `${publicBaseUrl()}/auth/threads/callback`;
  const missing: string[] = [];
  if (!config.threads.appId) missing.push('THREADS_APP_ID（またはMETA_APP_ID）');
  if (!config.threads.appSecret) missing.push('THREADS_APP_SECRET（またはMETA_APP_SECRET）');
  if (missing.length > 0) {
    res.status(200).send(setupGuideHtml('Threads', redirectUri, missing));
    return;
  }

  const state = saveState('threads');
  const url = new URL('https://threads.net/oauth/authorize');
  url.searchParams.set('client_id', config.threads.appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', THREADS_SCOPES);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  res.redirect(url.toString());
});

authRouter.get('/threads/callback', async (req, res) => {
  const { code, state } = req.query as { code?: string; state?: string };
  if (!code || !state || !takeState(state)) {
    res.status(400).send('不正なstateまたはcodeです');
    return;
  }
  try {
    // 短期トークン取得
    const short = await request<{ access_token: string; user_id: string }>(
      'https://graph.threads.net/oauth/access_token',
      {
        method: 'POST',
        form: {
          client_id: config.threads.appId,
          client_secret: config.threads.appSecret,
          grant_type: 'authorization_code',
          redirect_uri: `${publicBaseUrl()}/auth/threads/callback`,
          code,
        },
      },
    );
    // 長期トークン（60日）へ交換
    const long = await request<{ access_token: string; expires_in: number }>(
      'https://graph.threads.net/access_token',
      {
        query: {
          grant_type: 'th_exchange_token',
          client_secret: config.threads.appSecret,
          access_token: short.access_token,
        },
      },
    );
    // ユーザー名取得
    let username: string | undefined;
    try {
      const me = await request<{ username?: string }>('https://graph.threads.net/v1.0/me', {
        query: { fields: 'username', access_token: long.access_token },
      });
      username = me.username;
    } catch {
      /* noop */
    }
    upsertAccount({
      platform: 'threads',
      username,
      platform_user_id: short.user_id,
      access_token: long.access_token,
      token_expires_at: new Date(Date.now() + long.expires_in * 1000).toISOString(),
      scopes: THREADS_SCOPES,
    });
    log.info(`Threads連携完了 user=${username ?? short.user_id}`);
    res.redirect('/?connected=threads');
  } catch (err) {
    log.error('Threads OAuth失敗', err);
    res.status(502).send(`Threads連携に失敗しました: ${err instanceof Error ? err.message : err}`);
  }
});

// ===================== X (Twitter) OAuth2 PKCE =====================

authRouter.get('/x/start', (_req, res) => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = saveState('x', verifier);
  const url = new URL('https://twitter.com/i/oauth2/authorize');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.x.clientId);
  url.searchParams.set('redirect_uri', `${publicBaseUrl()}/auth/x/callback`);
  url.searchParams.set('scope', X_SCOPES);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});

authRouter.get('/x/callback', async (req, res) => {
  const { code, state } = req.query as { code?: string; state?: string };
  const saved = state ? takeState(state) : undefined;
  if (!code || !saved?.verifier) {
    res.status(400).send('不正なstateまたはcodeです');
    return;
  }
  try {
    const basic = Buffer.from(`${config.x.clientId}:${config.x.clientSecret}`).toString('base64');
    const token = await request<{ access_token: string; refresh_token?: string; expires_in: number }>(
      'https://api.twitter.com/2/oauth2/token',
      {
        method: 'POST',
        headers: { Authorization: `Basic ${basic}` },
        form: {
          grant_type: 'authorization_code',
          code,
          redirect_uri: `${publicBaseUrl()}/auth/x/callback`,
          code_verifier: saved.verifier,
          client_id: config.x.clientId,
        },
      },
    );
    const me = await request<{ data?: { id: string; username: string } }>('https://api.twitter.com/2/users/me', {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    upsertAccount({
      platform: 'x',
      username: me.data?.username,
      platform_user_id: me.data?.id,
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      token_expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
      scopes: X_SCOPES,
    });
    log.info(`X連携完了 user=${me.data?.username}`);
    res.redirect('/?connected=x');
  } catch (err) {
    log.error('X OAuth失敗', err);
    res.status(502).send(`X連携に失敗しました: ${err instanceof Error ? err.message : err}`);
  }
});

// ===================== Instagram OAuth（Facebookログイン経由） =====================

const IG_SCOPES = [
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_insights',
  'instagram_manage_comments',
  'pages_show_list',
  'pages_read_engagement',
  'business_management',
].join(',');

authRouter.get('/instagram/start', (_req, res) => {
  if (!config.meta.appId) {
    res.status(400).send('META_APP_ID が未設定です。.env を設定してください。');
    return;
  }
  const state = saveState('instagram');
  const url = new URL('https://www.facebook.com/v21.0/dialog/oauth');
  url.searchParams.set('client_id', config.meta.appId);
  url.searchParams.set('redirect_uri', `${publicBaseUrl()}/auth/instagram/callback`);
  url.searchParams.set('scope', IG_SCOPES);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  res.redirect(url.toString());
});

interface FbPage {
  id: string;
  name: string;
  access_token: string;
  instagram_business_account?: { id: string; username?: string };
}

authRouter.get('/instagram/callback', async (req, res) => {
  const { code, state } = req.query as { code?: string; state?: string };
  if (!code || !state || !takeState(state)) {
    res.status(400).send('不正なstateまたはcodeです');
    return;
  }
  const redirectUri = `${publicBaseUrl()}/auth/instagram/callback`;
  try {
    // 短期ユーザートークン
    const short = await request<{ access_token: string }>('https://graph.facebook.com/v21.0/oauth/access_token', {
      query: {
        client_id: config.meta.appId,
        client_secret: config.meta.appSecret,
        redirect_uri: redirectUri,
        code,
      },
    });
    // 長期ユーザートークン（約60日）
    const long = await request<{ access_token: string; expires_in?: number }>(
      'https://graph.facebook.com/v21.0/oauth/access_token',
      {
        query: {
          grant_type: 'fb_exchange_token',
          client_id: config.meta.appId,
          client_secret: config.meta.appSecret,
          fb_exchange_token: short.access_token,
        },
      },
    );
    // 連携中のFacebookページ一覧とIGビジネスアカウントを取得
    const pages = await request<{ data?: FbPage[] }>('https://graph.facebook.com/v21.0/me/accounts', {
      query: {
        fields: 'id,name,access_token,instagram_business_account{id,username}',
        access_token: long.access_token,
      },
    });
    const page = (pages.data ?? []).find((p) => p.instagram_business_account?.id);
    if (!page || !page.instagram_business_account) {
      res
        .status(400)
        .send(
          'Instagramビジネスアカウントに紐づくFacebookページが見つかりませんでした。FacebookページとIGビジネス/クリエイターアカウントの連携を確認してください。',
        );
      return;
    }
    const ig = page.instagram_business_account;
    // 投稿・インサイトにはページアクセストークンを使用（長期ユーザートークン由来のため実質無期限）
    upsertAccount({
      platform: 'instagram',
      username: ig.username,
      platform_user_id: ig.id,
      access_token: page.access_token,
      token_expires_at: long.expires_in
        ? new Date(Date.now() + long.expires_in * 1000).toISOString()
        : null,
      scopes: IG_SCOPES,
    });
    log.info(`Instagram連携完了 ig=${ig.username ?? ig.id} page=${page.name}`);
    res.redirect('/?connected=instagram');
  } catch (err) {
    log.error('Instagram OAuth失敗', err);
    res.status(502).send(`Instagram連携に失敗しました: ${err instanceof Error ? err.message : err}`);
  }
});
