import ngrok, { type Listener } from '@ngrok/ngrok';
import { config } from '../config/index.js';
import { getSetting, setSetting, db } from '../db/index.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('tunnel');

let listener: Listener | null = null;

export interface TunnelStatus {
  running: boolean;
  url: string | null;
  authtokenPresent: boolean;
}

/** 保存済み(設定) > 環境変数 の順で authtoken を解決 */
function resolveAuthtoken(): string {
  return (getSetting('ngrok_authtoken') || process.env.NGROK_AUTHTOKEN || '').trim();
}

export function tunnelStatus(): TunnelStatus {
  return {
    running: !!listener,
    url: listener ? listener.url() ?? null : null,
    authtokenPresent: !!resolveAuthtoken(),
  };
}

/** ngrok authtoken を保存（無料アカウントの dashboard.ngrok.com で取得） */
export function saveAuthtoken(token: string): void {
  setSetting('ngrok_authtoken', token.trim());
}

/**
 * ngrokトンネルを起動し、ローカルサーバー(config.port)を公開HTTPSで露出する。
 * 取得した公開URLを設定に保存し、OAuthコールバック等の基準URLにする。
 */
export async function startTunnel(opts?: { authtoken?: string; domain?: string }): Promise<TunnelStatus> {
  if (listener) return tunnelStatus();

  const authtoken = (opts?.authtoken ?? resolveAuthtoken()).trim();
  if (!authtoken) {
    throw new Error('ngrok authtoken が未設定です。dashboard.ngrok.com で取得して保存してください。');
  }
  if (opts?.authtoken) saveAuthtoken(opts.authtoken);

  try {
    listener = await ngrok.forward({
      addr: config.port,
      authtoken,
      ...(opts?.domain ? { domain: opts.domain } : {}),
    });
  } catch (err) {
    listener = null;
    throw new Error(`ngrokトンネルの起動に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
  }

  const url = listener.url() ?? '';
  // 稼働中はこのURLを公開ベースURLとして採用
  setSetting('public_base_url_override', url);
  log.info(`ngrokトンネル起動: ${url} -> http://localhost:${config.port}`);
  return tunnelStatus();
}

/** トンネルを停止し、公開URLの上書きを解除する */
export async function stopTunnel(): Promise<TunnelStatus> {
  if (listener) {
    try {
      await listener.close();
    } catch (err) {
      log.warn('トンネル停止時のエラー', err instanceof Error ? err.message : err);
    }
    listener = null;
  }
  db().prepare("DELETE FROM settings WHERE key = 'public_base_url_override'").run();
  log.info('ngrokトンネルを停止しました');
  return tunnelStatus();
}
