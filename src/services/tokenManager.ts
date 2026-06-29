import { request } from '../utils/http.js';
import { config } from '../config/index.js';
import { listAccounts, updateAccountTokens } from '../db/accounts.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('token');

/** 残り日数を計算 */
function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  return (new Date(iso).getTime() - Date.now()) / 86_400_000;
}

/**
 * Threads/Instagram の長期トークン（60日）を更新する。
 * 失効30日前を切ったものを refresh_access_token で延長する。
 */
export async function refreshExpiringTokens(): Promise<void> {
  for (const acc of listAccounts()) {
    if (acc.status !== 'connected' || !acc.access_token) continue;
    const remaining = daysUntil(acc.token_expires_at);
    if (remaining === null || remaining > 30) continue;

    try {
      if (acc.platform === 'threads') {
        const res = await request<{ access_token: string; expires_in: number }>(
          'https://graph.threads.net/refresh_access_token',
          { query: { grant_type: 'th_refresh_token', access_token: acc.access_token } },
        );
        updateAccountTokens(acc.id, {
          access_token: res.access_token,
          token_expires_at: new Date(Date.now() + res.expires_in * 1000).toISOString(),
        });
        log.info(`Threadsトークン更新 account=${acc.id}`);
      } else if (acc.platform === 'instagram') {
        const res = await request<{ access_token: string; expires_in: number }>(
          'https://graph.facebook.com/v21.0/oauth/access_token',
          {
            query: {
              grant_type: 'fb_exchange_token',
              client_id: config.meta.appId,
              client_secret: config.meta.appSecret,
              fb_exchange_token: acc.access_token,
            },
          },
        );
        updateAccountTokens(acc.id, {
          access_token: res.access_token,
          token_expires_at: new Date(Date.now() + (res.expires_in ?? 5_184_000) * 1000).toISOString(),
        });
        log.info(`Instagramトークン更新 account=${acc.id}`);
      }
      // X はトークン無期限（リフレッシュは別途refresh_token利用、本MVPでは省略）
    } catch (err) {
      log.error(`トークン更新失敗 account=${acc.id}`, err);
      updateAccountTokens(acc.id, { status: 'expired' });
    }
  }
}

/**
 * 認可失効（非公開アカウントの90日制限など）が近いアカウントを返す。
 * ダッシュボードで再連携を促すために使う。
 */
export function accountsNeedingReauth(): { id: number; platform: string; daysLeft: number }[] {
  const out: { id: number; platform: string; daysLeft: number }[] = [];
  for (const acc of listAccounts()) {
    const d = daysUntil(acc.authorization_expires_at);
    if (d !== null && d < 7) out.push({ id: acc.id, platform: acc.platform, daysLeft: Math.floor(d) });
  }
  return out;
}
