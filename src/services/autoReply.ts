import { db, getSetting } from '../db/index.js';
import { getAccountByPlatform } from '../db/accounts.js';
import { getAdapter } from '../platforms/index.js';
import { generateReply } from './contentGenerator.js';
import type { Platform } from '../config/index.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('auto-reply');

export interface ReplyEvent {
  platform: Platform;
  triggerType: 'mention' | 'reply';
  /** 返信先の投稿/コメントID */
  sourceId: string;
  incomingText: string;
}

function logRow(e: ReplyEvent, accountId: number | null, status: string, replyText?: string, replyId?: string): void {
  db()
    .prepare(
      `INSERT INTO reply_log(platform, account_id, trigger_type, source_id, incoming_text, reply_text, reply_post_id, status)
       VALUES(?,?,?,?,?,?,?,?)`,
    )
    .run(e.platform, accountId, e.triggerType, e.sourceId, e.incomingText, replyText ?? null, replyId ?? null, status);
}

/**
 * Webhook由来のメンション/リプライに対し、AI返信を生成して自動投稿する。
 * バックグラウンドで実行し、Webhookハンドラは即200を返すこと。
 */
export async function handleReplyEvent(e: ReplyEvent): Promise<void> {
  if (getSetting('auto_reply_enabled') !== 'true') {
    logRow(e, null, 'skipped');
    return;
  }
  const account = getAccountByPlatform(e.platform);
  if (!account) {
    log.warn(`返信スキップ: ${e.platform} アカウント未連携`);
    logRow(e, null, 'skipped');
    return;
  }

  try {
    const replyText = await generateReply({
      platform: e.platform,
      incomingText: e.incomingText,
      persona: getSetting('reply_persona') ?? undefined,
      knowledge: getSetting('reply_knowledge') ?? undefined,
    });
    if (!replyText) {
      logRow(e, account.id, 'skipped');
      return;
    }
    const res = await getAdapter(e.platform).reply(account, e.sourceId, { text: replyText });
    logRow(e, account.id, 'replied', replyText, res.platformPostId);
    log.info(`自動返信 ${e.platform} source=${e.sourceId} -> ${res.platformPostId}`);
  } catch (err) {
    log.error(`自動返信失敗 ${e.platform}`, err);
    logRow(e, account.id, 'failed', err instanceof Error ? err.message : String(err));
  }
}

export function listReplyLog(limit = 50): unknown[] {
  return db().prepare('SELECT * FROM reply_log ORDER BY created_at DESC LIMIT ?').all(limit);
}
