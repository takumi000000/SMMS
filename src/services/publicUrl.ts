import { config } from '../config/index.js';
import { getSetting } from '../db/index.js';

/**
 * 現在有効な公開ベースURLを返す。
 * ngrokトンネル稼働中はそのURLを、無ければ .env の PUBLIC_BASE_URL を使う。
 * OAuthのコールバックURLやWebhook URLはこれを基準にする。
 */
export function publicBaseUrl(): string {
  const override = getSetting('public_base_url_override');
  return (override || config.publicBaseUrl).replace(/\/$/, '');
}
