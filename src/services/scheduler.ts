import cron from 'node-cron';
import { getDuePosts } from '../db/posts.js';
import { publishPost } from './publisher.js';
import { refreshExpiringTokens } from './tokenManager.js';
import { refreshInsights } from './analytics.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('scheduler');

let publishing = false;

/** 予約投稿の到来チェック（毎分） */
async function tick(): Promise<void> {
  if (publishing) return; // 多重実行防止
  publishing = true;
  try {
    const due = getDuePosts(new Date().toISOString());
    if (due.length > 0) log.info(`予約投稿 ${due.length}件を公開します`);
    for (const post of due) {
      try {
        await publishPost(post.id);
      } catch (err) {
        log.error(`公開エラー post=${post.id}`, err);
      }
    }
  } finally {
    publishing = false;
  }
}

/** スケジューラを起動する */
export function startScheduler(): void {
  // 毎分: 予約投稿チェック
  cron.schedule('* * * * *', () => {
    void tick();
  });

  // 毎時0分: インサイト自動取得（初動〜推移データを蓄積し傾向分析に活用）
  cron.schedule('0 * * * *', () => {
    void refreshInsights().catch((e) => log.error('インサイト取得エラー', e));
  });

  // 毎日 04:00: トークン自動リフレッシュ（60日トークンを30日サイクルで更新）
  cron.schedule('0 4 * * *', () => {
    void refreshExpiringTokens().catch((e) => log.error('トークン更新エラー', e));
  });

  log.info('スケジューラを起動しました（予約投稿: 毎分 / インサイト: 毎時 / トークン更新: 毎日4時）');
}
