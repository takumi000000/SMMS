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

const log = createLogger('threads');
const BASE = 'https://graph.threads.net/v1.0';

// コンテナ処理待ちのポーリング設定（メディアのトランスコードに通常30秒程度）
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_ATTEMPTS = 30; // 最大約90秒

interface ContainerStatus {
  status: 'IN_PROGRESS' | 'FINISHED' | 'ERROR' | 'EXPIRED' | 'PUBLISHED';
  error_message?: string;
}

/**
 * Threads アダプタ。
 * メディアコンテナ方式（非同期2段階 + ポーリング）と動的レート制限に対応。
 */
export class ThreadsAdapter implements SocialPlatformAdapter {
  readonly platform = 'threads' as const;

  validateContent(content: PostContent): ValidationResult {
    return validateForPlatform('threads', content);
  }

  /** コンテナを作成し、本体（テキスト/単体メディア/カルーセル）に応じてcreation_idを返す */
  private async createContainer(
    account: Account,
    content: PostContent,
    extra: Record<string, string | undefined> = {},
  ): Promise<string> {
    // Threadsは認証ユーザーを 'me' で参照できる。保存した数値IDに依存せず確実に投稿できる
    const userId = 'me';
    const token = account.access_token!;
    const media = content.media ?? [];

    const baseParams: Record<string, string | undefined> = {
      text: content.text || undefined,
      topic_tag: content.topicTag?.replace(/^#/, '') || undefined,
      access_token: token,
      ...extra,
    };

    let params: Record<string, string | undefined>;

    if (media.length === 0) {
      params = { ...baseParams, media_type: 'TEXT' };
    } else if (media.length === 1) {
      const m = media[0]!;
      params =
        m.type === 'video'
          ? { ...baseParams, media_type: 'VIDEO', video_url: m.url }
          : { ...baseParams, media_type: 'IMAGE', image_url: m.url };
    } else {
      // カルーセル: 各アイテムを is_carousel_item で作成 → CAROUSEL親を作成
      const children: string[] = [];
      for (const m of media) {
        const childRes = await request<{ id: string }>(`${BASE}/${userId}/threads`, {
          method: 'POST',
          query: {
            media_type: m.type === 'video' ? 'VIDEO' : 'IMAGE',
            [m.type === 'video' ? 'video_url' : 'image_url']: m.url,
            is_carousel_item: 'true',
            access_token: token,
          },
        });
        children.push(childRes.id);
      }
      params = { ...baseParams, media_type: 'CAROUSEL', children: children.join(',') };
    }

    const res = await request<{ id: string }>(`${BASE}/${userId}/threads`, {
      method: 'POST',
      query: params as Record<string, string>,
    });
    return res.id;
  }

  /** コンテナがFINISHEDになるまでポーリング（完了Webhookが無いため必須） */
  private async waitForContainer(containerId: string, token: string): Promise<void> {
    for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
      const res = await request<ContainerStatus>(`${BASE}/${containerId}`, {
        query: { fields: 'status,error_message', access_token: token },
      });
      if (res.status === 'FINISHED') return;
      if (res.status === 'ERROR' || res.status === 'EXPIRED') {
        throw new Error(`コンテナ処理失敗: ${res.status} ${res.error_message ?? ''}`);
      }
      log.debug(`コンテナ待機中 (${i + 1}/${POLL_MAX_ATTEMPTS}) status=${res.status}`);
      await sleep(POLL_INTERVAL_MS);
    }
    throw new Error('コンテナ処理がタイムアウトしました');
  }

  private async publishContainer(account: Account, containerId: string): Promise<PublishResult> {
    // Threadsは認証ユーザーを 'me' で参照できる。保存した数値IDに依存せず確実に投稿できる
    const userId = 'me';
    const token = account.access_token!;
    const res = await request<{ id: string }>(`${BASE}/${userId}/threads_publish`, {
      method: 'POST',
      query: { creation_id: containerId, access_token: token },
    });

    // パーマリンク取得（任意）
    let permalink: string | undefined;
    try {
      const detail = await request<{ permalink?: string }>(`${BASE}/${res.id}`, {
        query: { fields: 'permalink', access_token: token },
      });
      permalink = detail.permalink;
    } catch {
      /* 取得失敗は無視 */
    }

    return { platformPostId: res.id, permalink, containerId };
  }

  async publish(account: Account, content: PostContent): Promise<PublishResult> {
    const token = account.access_token!;
    log.info(`投稿コンテナ作成 user=${account.username ?? account.platform_user_id}`);
    const containerId = await this.createContainer(account, content);

    // テキスト単体でも即時公開できるが、メディアありの場合はポーリング必須
    if ((content.media?.length ?? 0) > 0) {
      await this.waitForContainer(containerId, token);
    } else {
      // テキストでも僅かな処理時間があるため軽く待つ
      await sleep(1000);
    }
    return this.publishContainer(account, containerId);
  }

  async reply(account: Account, targetPostId: string, content: PostContent): Promise<PublishResult> {
    const token = account.access_token!;
    const containerId = await this.createContainer(account, content, { reply_to_id: targetPostId });
    if ((content.media?.length ?? 0) > 0) await this.waitForContainer(containerId, token);
    else await sleep(1000);
    return this.publishContainer(account, containerId);
  }

  async deletePost(account: Account, platformPostId: string): Promise<void> {
    await request(`${BASE}/${platformPostId}`, {
      method: 'DELETE',
      query: { access_token: account.access_token! },
    });
  }

  async getInsights(account: Account, platformPostId?: string): Promise<Insights> {
    const token = account.access_token!;
    const metricsList = platformPostId
      ? 'views,likes,replies,reposts,quotes,shares'
      : 'views,likes,replies,reposts,quotes,followers_count';
    const target = platformPostId ?? 'me';
    const path = platformPostId ? `${BASE}/${target}/insights` : `${BASE}/${target}/threads_insights`;

    const res = await request<{ data?: Array<{ name: string; values?: Array<{ value: number }>; total_value?: { value: number } }> }>(
      path,
      { query: { metric: metricsList, access_token: token } },
    );

    const metrics: Record<string, number> = {};
    for (const d of res.data ?? []) {
      metrics[d.name] = d.total_value?.value ?? d.values?.[0]?.value ?? 0;
    }
    return { platformPostId, metrics, fetchedAt: new Date().toISOString() };
  }

  /** トークンの有効性を /me（threads_basicで可）で確認する診断用メソッド */
  async verifyToken(account: Account): Promise<{ ok: boolean; detail: string; username?: string }> {
    try {
      const me = await request<{ id?: string; username?: string }>(`${BASE}/me`, {
        query: { fields: 'id,username', access_token: account.access_token! },
      });
      return { ok: !!me.id, detail: 'OK', username: me.username };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /** 動的レート制限（quota）を取得。投稿前にスケジューラがチェックして遅延判断する */
  async getRateLimit(account: Account): Promise<RateLimitStatus> {
    // Threadsは認証ユーザーを 'me' で参照できる。保存した数値IDに依存せず確実に投稿できる
    const userId = 'me';
    const res = await request<{
      data?: Array<{
        quota_usage?: number;
        config?: { quota_total?: number };
        reply_quota_usage?: number;
        reply_config?: { quota_total?: number };
        delete_quota_usage?: number;
        delete_config?: { quota_total?: number };
      }>;
    }>(`${BASE}/${userId}/threads_publishing_limit`, {
      query: {
        fields: 'quota_usage,config,reply_quota_usage,reply_config,delete_quota_usage,delete_config',
        access_token: account.access_token!,
      },
    });
    const d = res.data?.[0] ?? {};
    const remaining = (used?: number, total?: number) =>
      total !== undefined && used !== undefined ? Math.max(0, total - used) : null;

    return {
      postsRemaining: remaining(d.quota_usage, d.config?.quota_total ?? 250),
      repliesRemaining: remaining(d.reply_quota_usage, d.reply_config?.quota_total ?? 1000),
      deletesRemaining: remaining(d.delete_quota_usage, d.delete_config?.quota_total),
      raw: d,
    };
  }
}
