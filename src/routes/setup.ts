import { Router } from 'express';
import { config } from '../config/index.js';
import { publicBaseUrl } from '../services/publicUrl.js';

export const setupRouter = Router();

/** publicBaseUrl が OAuth（特にThreads/Meta=HTTPS必須）に使えるかを判定 */
function publicUrlIssue(url: string): string | null {
  if (!/^https:\/\//i.test(url)) return 'OAuthにはHTTPSの公開URLが必要です（http不可）';
  if (/localhost|127\.0\.0\.1/i.test(url)) return 'localhostはThreads/Meta OAuthで使えません（公開HTTPS URLが必要）';
  return null;
}

/**
 * 各プラットフォームのOAuth設定状況を返す。
 * ダッシュボードの「OAuthセットアップ」表示に使う。
 */
setupRouter.get('/', (_req, res) => {
  const base = publicBaseUrl();
  const urlIssue = publicUrlIssue(base);

  res.json({
    publicBaseUrl: base,
    publicUrlIssue: urlIssue,
    platforms: {
      threads: {
        configured: !!config.threads.appId && !!config.threads.appSecret,
        appIdPresent: !!config.threads.appId,
        secretPresent: !!config.threads.appSecret,
        redirectUri: `${base}/auth/threads/callback`,
        startUrl: '/auth/threads/start',
      },
      instagram: {
        configured: !!config.meta.appId && !!config.meta.appSecret,
        appIdPresent: !!config.meta.appId,
        secretPresent: !!config.meta.appSecret,
        redirectUri: `${base}/auth/instagram/callback`,
        startUrl: '/auth/instagram/start',
      },
      x: {
        configured: !!config.x.clientId && !!config.x.clientSecret,
        appIdPresent: !!config.x.clientId,
        secretPresent: !!config.x.clientSecret,
        redirectUri: `${base}/auth/x/callback`,
        startUrl: '/auth/x/start',
      },
    },
  });
});
