import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('codex');

/**
 * codex app-server（ローカルWebSocket / JSON-RPC）クライアント。
 * リクエストごとに接続を開き、initialize → thread/start → turn/start を実行し、
 * アシスタントメッセージを収集して返す。
 *
 * 事前にユーザーがターミナルで以下を起動しておく必要がある:
 *   codex app-server --listen ws://127.0.0.1:7888   （npm run codex でも可）
 */

interface JsonRpcMessage {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message?: string };
}

const CONNECT_TIMEOUT_MS = 5000;
const TURN_TIMEOUT_MS = 120_000;

/** app-serverが起動しているかを軽く確認（/readyz） */
export async function codexHealth(): Promise<{ ok: boolean; detail?: string }> {
  const httpUrl = config.codex.url.replace(/^ws/, 'http').replace(/\/$/, '') + '/readyz';
  try {
    const res = await fetch(httpUrl, { signal: AbortSignal.timeout(2000) });
    return { ok: res.ok, detail: res.ok ? 'ready' : `status ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 1回の生成リクエストを実行する。
 * @param system システム/開発者向け指示
 * @param user   ユーザープロンプト
 */
export function codexGenerate(system: string, user: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(config.codex.url);
    } catch (err) {
      reject(new Error(`codex app-serverへ接続できません: ${err instanceof Error ? err.message : err}`));
      return;
    }

    let nextId = 0;
    let threadId: string | null = null;
    let agentText = '';
    let settled = false;
    const send = (method: string, params: unknown) => ws.send(JSON.stringify({ id: ++nextId, method, params }));

    const connectTimer = setTimeout(() => fail('codex app-serverへの接続がタイムアウトしました（起動していますか？）'), CONNECT_TIMEOUT_MS);
    const turnTimer = setTimeout(() => fail('codexの応答がタイムアウトしました'), TURN_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(connectTimer);
      clearTimeout(turnTimer);
      try {
        ws.close();
      } catch {
        /* noop */
      }
    }
    function fail(msg: string) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    }
    function done(text: string) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(text);
    }

    ws.onopen = () => {
      clearTimeout(connectTimer);
      send('initialize', { clientInfo: { name: 'sns-marketing-system', title: null, version: '0.1' }, capabilities: null });
    };

    ws.onerror = () => fail('codex app-serverとの通信に失敗しました');
    ws.onclose = () => {
      if (!settled) fail('codex app-serverとの接続が切断されました');
    };

    ws.onmessage = (ev) => {
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      } catch {
        return;
      }

      // 通知
      if (msg.method) {
        switch (msg.method) {
          case 'item/agentMessage/delta':
            agentText += (msg.params as { delta?: string }).delta ?? '';
            break;
          case 'item/completed': {
            const item = (msg.params as { item?: { type?: string; text?: string } }).item;
            if (item?.type === 'agentMessage' && item.text) agentText = item.text;
            break;
          }
          case 'turn/completed':
            done(agentText);
            break;
          case 'error':
            fail((msg.params as { error?: { message?: string } })?.error?.message ?? 'codexエラー');
            break;
        }
        return;
      }

      // レスポンス
      if (msg.error) {
        fail(msg.error.message ?? 'codex JSON-RPCエラー');
        return;
      }
      const result = msg.result as { thread?: { id: string } } | undefined;
      if (msg.id === 1) {
        // initialize 完了 → スレッド作成（systemは開発者向け指示として渡す）
        send('thread/start', {
          cwd: process.cwd(),
          approvalPolicy: 'never',
          sandbox: 'read-only',
          developerInstructions: system || null,
          ...(config.codex.model ? { model: config.codex.model } : {}),
        });
      } else if (result?.thread?.id) {
        threadId = result.thread.id;
        send('turn/start', { threadId, input: [{ type: 'text', text: user, text_elements: [] }] });
      }
    };
  }).then((text) => {
    if (!text.trim()) throw new Error('codexから空の応答が返りました（利用上限の可能性があります）');
    log.info('codex生成完了');
    return text;
  });
}
