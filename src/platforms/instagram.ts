import { request, sleep } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { validateForPlatform } from './validation.js';
import type {
  Account,
  Insights,
  PostContent,
  PublishResult,
  RateLimitStatus,
  SocialPlatformAdapter,
  ValidationResult,
} from './types.js';

const log = createLogger('instagram');
const BASE = 'https://graph.facebook.com/v21.0';
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_ATTEMPTS = 30;

/**
 * Instagram (Graph API) アダプタ。
 * メディア必須・コンテナ方式。caption にハッシュタグを埋め込む。
 */
export class InstagramAdapter implements SocialPlatformAdapter {
  readonly platform = 'instagram' as const;

  validateContent(content: PostContent): ValidationResult {
    return validateForPlatform('instagram', content);
  }

  /** caption = 本文 + ハッシュタグ（IGは複数タグ可） */
  private buildCaption(content: PostContent): string {
    const tags = (content.tags ?? []).map((t) => (t.startsWith('#') ? t : `#${t}`));
    return [content.text, tags.join(' ')].filter(Boolean).join('\n\n');
  }

  private async createContainer(account: Account, content: PostContent): Promise<string> {
    const userId = account.platform_user_id!;
    const token = account.access_token!;
    const media = content.media ?? [];
    const caption = this.buildCaption(content);

    if (media.length === 1) {
      const m = media[0]!;
      const res = await request<{ id: string }>(`${BASE}/${userId}/media`, {
        method: 'POST',
        query: {
          caption,
          access_token: token,
          ...(m.type === 'video'
            ? { media_type: 'REELS', video_url: m.url }
            : { image_url: m.url }),
        },
      });
      return res.id;
    }

    // カルーセル
    const children: string[] = [];
    for (const m of media) {
      const childRes = await request<{ id: string }>(`${BASE}/${userId}/media`, {
        method: 'POST',
        query: {
          is_carousel_item: 'true',
          access_token: token,
          ...(m.type === 'video' ? { media_type: 'VIDEO', video_url: m.url } : { image_url: m.url }),
        },
      });
      children.push(childRes.id);
    }
    const parent = await request<{ id: string }>(`${BASE}/${userId}/media`, {
      method: 'POST',
      query: { media_type: 'CAROUSEL', children: children.join(','), caption, access_token: token },
    });
    return parent.id;
  }

  private async waitForContainer(containerId: string, token: string): Promise<void> {
    for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
      const res = await request<{ status_code: string }>(`${BASE}/${containerId}`, {
        query: { fields: 'status_code', access_token: token },
      });
      if (res.status_code === 'FINISHED') return;
      if (res.status_code === 'ERROR' || res.status_code === 'EXPIRED') {
        throw new Error(`IGコンテナ処理失敗: ${res.status_code}`);
      }
      log.debug(`IGコンテナ待機中 (${i + 1}) ${res.status_code}`);
      await sleep(POLL_INTERVAL_MS);
    }
    throw new Error('IGコンテナ処理がタイムアウトしました');
  }

  async publish(account: Account, content: PostContent): Promise<PublishResult> {
    const userId = account.platform_user_id!;
    const token = account.access_token!;
    const containerId = await this.createContainer(account, content);
    await this.waitForContainer(containerId, token);
    const res = await request<{ id: string }>(`${BASE}/${userId}/media_publish`, {
      method: 'POST',
      query: { creation_id: containerId, access_token: token },
    });

    let permalink: string | undefined;
    try {
      const d = await request<{ permalink?: string }>(`${BASE}/${res.id}`, {
        query: { fields: 'permalink', access_token: token },
      });
      permalink = d.permalink;
    } catch {
      /* noop */
    }
    return { platformPostId: res.id, permalink, containerId };
  }

  /** IGの「返信」はコメントへの返信。targetはコメントIDを想定 */
  async reply(account: Account, targetCommentId: string, content: PostContent): Promise<PublishResult> {
    const res = await request<{ id: string }>(`${BASE}/${targetCommentId}/replies`, {
      method: 'POST',
      query: { message: content.text, access_token: account.access_token! },
    });
    return { platformPostId: res.id };
  }

  async deletePost(account: Account, platformPostId: string): Promise<void> {
    // 注: IG Graph APIはフィード投稿の削除に非対応のケースがある（コメントは削除可）
    await request(`${BASE}/${platformPostId}`, {
      method: 'DELETE',
      query: { access_token: account.access_token! },
    });
  }

  async getInsights(account: Account, platformPostId?: string): Promise<Insights> {
    const token = account.access_token!;
    if (!platformPostId) {
      // アカウントインサイト
      const res = await request<{ data?: Array<{ name: string; values?: Array<{ value: number }> }> }>(
        `${BASE}/${account.platform_user_id}/insights`,
        { query: { metric: 'reach,follower_count', period: 'day', access_token: token } },
      );
      const metrics: Record<string, number> = {};
      for (const d of res.data ?? []) metrics[d.name] = d.values?.[0]?.value ?? 0;
      return { metrics, fetchedAt: new Date().toISOString() };
    }
    const res = await request<{ data?: Array<{ name: string; values?: Array<{ value: number }> }> }>(
      `${BASE}/${platformPostId}/insights`,
      { query: { metric: 'impressions,reach,likes,comments,saved,shares', access_token: token } },
    );
    const metrics: Record<string, number> = {};
    for (const d of res.data ?? []) metrics[d.name] = d.values?.[0]?.value ?? 0;
    return { platformPostId, metrics, fetchedAt: new Date().toISOString() };
  }

  async getRateLimit(account: Account): Promise<RateLimitStatus> {
    // IGは content publishing limit エンドポイントで24h内の公開数を返す
    try {
      const res = await request<{ data?: Array<{ quota_usage?: number; config?: { quota_total?: number } }> }>(
        `${BASE}/${account.platform_user_id}/content_publishing_limit`,
        { query: { fields: 'quota_usage,config', access_token: account.access_token! } },
      );
      const d = res.data?.[0] ?? {};
      const total = d.config?.quota_total ?? 100;
      return {
        postsRemaining: d.quota_usage !== undefined ? Math.max(0, total - d.quota_usage) : null,
        repliesRemaining: null,
        deletesRemaining: null,
        raw: d,
      };
    } catch {
      return { postsRemaining: null, repliesRemaining: null, deletesRemaining: null };
    }
  }
}
