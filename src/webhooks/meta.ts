import { Router, raw } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config/index.js';
import { handleReplyEvent, type ReplyEvent } from '../services/autoReply.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('webhook');
export const webhookRouter = Router();

/** Webhook検証（Meta管理画面の登録時に呼ばれる） */
webhookRouter.get('/meta', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === config.meta.webhookVerifyToken) {
    log.info('Webhook検証成功');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

/** 署名検証（X-Hub-Signature-256） */
function verifySignature(rawBody: Buffer, signature?: string): boolean {
  if (!signature || !config.meta.appSecret) return false;
  const expected =
    'sha256=' + createHmac('sha256', config.meta.appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Webhook受信。署名検証→即200→バックグラウンドで自動返信処理。
 * 生ボディが必要なため raw パーサを使う。
 */
webhookRouter.post('/meta', raw({ type: '*/*' }), (req, res) => {
  const rawBody = req.body as Buffer;
  const sig = req.header('x-hub-signature-256');
  if (!verifySignature(rawBody, sig)) {
    log.warn('署名検証失敗');
    res.sendStatus(403);
    return;
  }
  // タイムアウト防止のため即座に200
  res.sendStatus(200);

  try {
    const payload = JSON.parse(rawBody.toString('utf8'));
    const events = parseMetaEvents(payload);
    for (const e of events) void handleReplyEvent(e);
  } catch (err) {
    log.error('Webloadペイロード解析失敗', err);
  }
});

/** Threads/IG のWebhookペイロードからReplyEventを抽出（簡易版） */
function parseMetaEvents(payload: unknown): ReplyEvent[] {
  const events: ReplyEvent[] = [];
  const p = payload as { object?: string; entry?: Array<{ changes?: Array<{ field?: string; value?: Record<string, unknown> }> }> };
  const platform = p.object === 'instagram' ? 'instagram' : 'threads';

  for (const entry of p.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const text = (v.text as string) ?? (v.message as string) ?? '';
      const id = (v.id as string) ?? (v.media_id as string) ?? (v.comment_id as string) ?? '';
      if (!id) continue;
      const triggerType = change.field?.includes('mention') ? 'mention' : 'reply';
      events.push({ platform, triggerType, sourceId: id, incomingText: text });
    }
  }
  return events;
}
