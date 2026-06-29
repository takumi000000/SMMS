import { db } from './index.js';
import type { Platform } from '../config/index.js';
import type { MediaItem } from '../platforms/types.js';

export interface PostRow {
  id: number;
  status: 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'canceled';
  content_text: string;
  media_json: string;
  topic_tag: string | null;
  tags_json: string;
  scheduled_at: string | null;
  source: 'manual' | 'ai';
  created_at: string;
  updated_at: string;
}

export interface PostTargetRow {
  id: number;
  post_id: number;
  platform: Platform;
  account_id: number;
  status: 'pending' | 'publishing' | 'published' | 'failed' | 'skipped';
  container_id: string | null;
  platform_post_id: string | null;
  permalink: string | null;
  error: string | null;
  published_at: string | null;
}

export interface CreatePostInput {
  text: string;
  media?: MediaItem[];
  topicTag?: string;
  tags?: string[];
  scheduledAt?: string | null;
  source?: 'manual' | 'ai';
  /** 配信先: { platform, accountId } の配列 */
  targets: { platform: Platform; accountId: number }[];
}

export function createPost(input: CreatePostInput): PostRow {
  const status = input.scheduledAt ? 'scheduled' : 'draft';
  const info = db()
    .prepare(
      `INSERT INTO posts(status, content_text, media_json, topic_tag, tags_json, scheduled_at, source)
       VALUES(?,?,?,?,?,?,?)`,
    )
    .run(
      status,
      input.text,
      JSON.stringify(input.media ?? []),
      input.topicTag ?? null,
      JSON.stringify(input.tags ?? []),
      input.scheduledAt ?? null,
      input.source ?? 'manual',
    );
  const postId = Number(info.lastInsertRowid);

  const insertTarget = db().prepare(
    'INSERT INTO post_targets(post_id, platform, account_id) VALUES(?,?,?)',
  );
  for (const t of input.targets) insertTarget.run(postId, t.platform, t.accountId);

  return getPost(postId)!;
}

export function getPost(id: number): PostRow | undefined {
  return db().prepare('SELECT * FROM posts WHERE id = ?').get(id) as unknown as PostRow | undefined;
}

export function getTargets(postId: number): PostTargetRow[] {
  return db().prepare('SELECT * FROM post_targets WHERE post_id = ?').all(postId) as unknown as PostTargetRow[];
}

export function listPosts(limit = 100): (PostRow & { targets: PostTargetRow[] })[] {
  const posts = db()
    .prepare('SELECT * FROM posts ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT ?')
    .all(limit) as unknown as PostRow[];
  return posts.map((p) => ({ ...p, targets: getTargets(p.id) }));
}

/** 公開時刻が到来したスケジュール投稿を取得 */
export function getDuePosts(nowIso: string): PostRow[] {
  return db()
    .prepare(
      "SELECT * FROM posts WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ?",
    )
    .all(nowIso) as unknown as PostRow[];
}

export function setPostStatus(id: number, status: PostRow['status']): void {
  db().prepare("UPDATE posts SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
}

export function updateTarget(id: number, fields: Partial<PostTargetRow>): void {
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const set = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => (fields as Record<string, string | number | null>)[k] ?? null);
  db()
    .prepare(`UPDATE post_targets SET ${set} WHERE id = ?`)
    .run(...values, id);
}

export function deletePost(id: number): void {
  db().prepare('DELETE FROM posts WHERE id = ?').run(id);
}
