import { Router } from 'express';
import { z } from 'zod';
import { createPost, listPosts, getPost, setPostStatus, deletePost as deletePostRow, getTargets } from '../db/posts.js';
import { getAccountByPlatform, getAccount } from '../db/accounts.js';
import { getAdapter } from '../platforms/index.js';
import { publishPost } from '../services/publisher.js';

export const postsRouter = Router();

const mediaSchema = z.array(z.object({ type: z.enum(['image', 'video']), url: z.string().url() }));

const createSchema = z.object({
  text: z.string().default(''),
  media: mediaSchema.optional(),
  topicTag: z.string().optional(),
  tags: z.array(z.string()).optional(),
  scheduledAt: z.string().datetime().nullable().optional(),
  source: z.enum(['manual', 'ai']).optional(),
  /**
   * 投稿モード:
   *  - auto : 予約時刻が来たら自動投稿（時刻未指定なら下書き）
   *  - draft: 予約時刻があっても下書きのまま（人間のレビュー後に手動公開）
   */
  mode: z.enum(['auto', 'draft']).optional(),
  /** 配信先プラットフォーム。account_idは各プラットフォームの連携済みアカウントを自動解決 */
  platforms: z.array(z.enum(['threads', 'instagram', 'x'])).min(1),
});

postsRouter.get('/', (_req, res) => {
  res.json({ posts: listPosts() });
});

/** 投稿バリデーション（プレビュー用） */
postsRouter.post('/validate', (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const content = {
    text: parsed.data.text,
    media: parsed.data.media,
    topicTag: parsed.data.topicTag,
    tags: parsed.data.tags,
  };
  const results = parsed.data.platforms.map((p) => ({
    platform: p,
    ...getAdapter(p).validateContent(content),
  }));
  res.json({ results });
});

postsRouter.post('/', (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;

  // 各プラットフォームの連携済みアカウントを解決
  const targets: { platform: 'threads' | 'instagram' | 'x'; accountId: number }[] = [];
  const missing: string[] = [];
  for (const p of d.platforms) {
    const acc = getAccountByPlatform(p);
    if (acc) targets.push({ platform: p, accountId: acc.id });
    else missing.push(p);
  }
  if (targets.length === 0) {
    res.status(400).json({ error: `連携済みアカウントがありません: ${missing.join(', ')}` });
    return;
  }

  const post = createPost({
    text: d.text,
    media: d.media,
    topicTag: d.topicTag,
    tags: d.tags,
    scheduledAt: d.scheduledAt ?? null,
    source: d.source,
    targets,
  });

  // 下書きモード: 予約時刻があっても自動公開せず下書きのまま保持（カレンダーには予定として表示）
  if (d.mode === 'draft' && post.status === 'scheduled') {
    setPostStatus(post.id, 'draft');
    post.status = 'draft';
  }
  res.json({ post: { ...post, targets: getTargets(post.id) }, skipped: missing });
});

/** 即時公開（または予約投稿の手動実行） */
postsRouter.post('/:id/publish', async (req, res) => {
  const post = getPost(Number(req.params.id));
  if (!post) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  try {
    const result = await publishPost(post.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** 予約キャンセル */
postsRouter.post('/:id/cancel', (req, res) => {
  setPostStatus(Number(req.params.id), 'canceled');
  res.json({ ok: true });
});

/** 公開済み投稿の削除（各プラットフォームからも削除を試行） */
postsRouter.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const post = getPost(id);
  if (!post) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const errors: Record<string, string> = {};
  for (const t of getTargets(id)) {
    if (t.platform_post_id) {
      const account = getAccount(t.account_id);
      if (account) {
        try {
          await getAdapter(t.platform).deletePost(account, t.platform_post_id);
        } catch (err) {
          errors[t.platform] = err instanceof Error ? err.message : String(err);
        }
      }
    }
  }
  deletePostRow(id);
  res.json({ ok: true, errors });
});
