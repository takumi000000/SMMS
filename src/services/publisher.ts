import { getAdapter } from '../platforms/index.js';
import { getAccount } from '../db/accounts.js';
import { getPost, getTargets, setPostStatus, updateTarget } from '../db/posts.js';
import type { PostContent } from '../platforms/types.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('publisher');

function toContent(post: ReturnType<typeof getPost>): PostContent {
  return {
    text: post!.content_text,
    media: JSON.parse(post!.media_json),
    topicTag: post!.topic_tag ?? undefined,
    tags: JSON.parse(post!.tags_json),
  };
}

/**
 * 1つの論理投稿を全ターゲット（Threads/IG/X）へ公開する。
 * ターゲット単位で成否を記録し、1つ失敗しても他は続行する。
 */
export async function publishPost(postId: number): Promise<{ ok: boolean; results: Record<string, string> }> {
  const post = getPost(postId);
  if (!post) throw new Error(`post ${postId} not found`);

  setPostStatus(postId, 'publishing');
  const content = toContent(post);
  const targets = getTargets(postId);
  const results: Record<string, string> = {};
  let anyOk = false;
  let anyFail = false;

  for (const target of targets) {
    if (target.status === 'published') {
      anyOk = true;
      continue;
    }
    const account = getAccount(target.account_id);
    const adapter = getAdapter(target.platform);

    try {
      if (!account || account.status !== 'connected') {
        throw new Error('アカウント未連携または失効');
      }

      // バリデーション
      const v = adapter.validateContent(content);
      if (!v.ok) throw new Error(v.errors.join(' / '));

      // 動的レート制限チェック（残量0なら今回はスキップ）
      try {
        const rl = await adapter.getRateLimit(account);
        if (rl.postsRemaining !== null && rl.postsRemaining <= 0) {
          updateTarget(target.id, { status: 'skipped', error: 'レート制限により延期' });
          results[target.platform] = 'skipped: レート制限';
          continue;
        }
      } catch {
        /* レート制限取得失敗は続行 */
      }

      updateTarget(target.id, { status: 'publishing' });
      const res = await adapter.publish(account, content);
      updateTarget(target.id, {
        status: 'published',
        platform_post_id: res.platformPostId,
        permalink: res.permalink ?? null,
        container_id: res.containerId ?? null,
        published_at: new Date().toISOString(),
        error: null,
      });
      results[target.platform] = `published: ${res.platformPostId}`;
      anyOk = true;
      log.info(`公開成功 post=${postId} ${target.platform} id=${res.platformPostId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateTarget(target.id, { status: 'failed', error: msg });
      results[target.platform] = `failed: ${msg}`;
      anyFail = true;
      log.error(`公開失敗 post=${postId} ${target.platform}: ${msg}`);
    }
  }

  setPostStatus(postId, anyFail && !anyOk ? 'failed' : 'published');
  return { ok: anyOk, results };
}
