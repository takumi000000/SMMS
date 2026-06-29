import { db } from '../db/index.js';
import { getAdapter } from '../platforms/index.js';
import { getAccount } from '../db/accounts.js';
import type { PostTargetRow } from '../db/posts.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('analytics');

/** 公開済みターゲットのインサイトを取得しDBへ保存 */
export async function refreshInsights(): Promise<number> {
  const targets = db()
    .prepare(
      "SELECT * FROM post_targets WHERE status = 'published' AND platform_post_id IS NOT NULL",
    )
    .all() as unknown as PostTargetRow[];

  let count = 0;
  for (const t of targets) {
    const account = getAccount(t.account_id);
    if (!account || account.status !== 'connected') continue;
    try {
      const insights = await getAdapter(t.platform).getInsights(account, t.platform_post_id!);
      db()
        .prepare(
          'INSERT INTO insights(platform, account_id, platform_post_id, metrics_json) VALUES(?,?,?,?)',
        )
        .run(t.platform, t.account_id, t.platform_post_id, JSON.stringify(insights.metrics));
      count++;
    } catch (err) {
      log.warn(`インサイト取得失敗 ${t.platform} ${t.platform_post_id}`, err instanceof Error ? err.message : err);
    }
  }
  log.info(`インサイト ${count}件を更新`);
  return count;
}

/** 投稿ごとの最新インサイトを集約して返す（ダッシュボード用） */
export function getInsightsSummary(): Array<{
  platform: string;
  platform_post_id: string;
  metrics: Record<string, number>;
  fetched_at: string;
}> {
  const rows = db()
    .prepare(
      `SELECT i.platform, i.platform_post_id, i.metrics_json, i.fetched_at
       FROM insights i
       JOIN (
         SELECT platform, platform_post_id, MAX(fetched_at) AS mx
         FROM insights GROUP BY platform, platform_post_id
       ) latest
       ON i.platform = latest.platform AND i.platform_post_id = latest.platform_post_id
          AND i.fetched_at = latest.mx
       ORDER BY i.fetched_at DESC`,
    )
    .all() as unknown as Array<{ platform: string; platform_post_id: string; metrics_json: string; fetched_at: string }>;

  return rows.map((r) => ({
    platform: r.platform,
    platform_post_id: r.platform_post_id,
    metrics: JSON.parse(r.metrics_json),
    fetched_at: r.fetched_at,
  }));
}

/**
 * インサイトの全履歴（取得スナップショットの時系列）を返す。
 * ダッシュボードの推移グラフ用。
 */
export function getInsightsHistory(): Array<{
  platform: string;
  platform_post_id: string;
  metrics: Record<string, number>;
  fetched_at: string;
}> {
  const rows = db()
    .prepare(
      'SELECT platform, platform_post_id, metrics_json, fetched_at FROM insights ORDER BY fetched_at ASC',
    )
    .all() as unknown as Array<{ platform: string; platform_post_id: string; metrics_json: string; fetched_at: string }>;
  return rows.map((r) => ({
    platform: r.platform,
    platform_post_id: r.platform_post_id,
    metrics: JSON.parse(r.metrics_json),
    fetched_at: r.fetched_at,
  }));
}

/**
 * 最新スナップショットをプラットフォーム別に合計した集計。
 * KPIカードや棒グラフ比較に使う。
 */
export function getPlatformTotals(): Array<{ platform: string; posts: number; metrics: Record<string, number> }> {
  const latest = getInsightsSummary();
  const byPlatform = new Map<string, { posts: number; metrics: Record<string, number> }>();
  for (const row of latest) {
    const entry = byPlatform.get(row.platform) ?? { posts: 0, metrics: {} };
    entry.posts += 1;
    for (const [k, v] of Object.entries(row.metrics)) {
      entry.metrics[k] = (entry.metrics[k] ?? 0) + (typeof v === 'number' ? v : 0);
    }
    byPlatform.set(row.platform, entry);
  }
  return [...byPlatform.entries()].map(([platform, e]) => ({ platform, ...e }));
}
