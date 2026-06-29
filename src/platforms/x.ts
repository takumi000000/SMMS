import { request } from '../utils/http.js';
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

const log = createLogger('x');
const BASE = 'https://api.twitter.com/2';
const UPLOAD = 'https://upload.twitter.com/1.1/media/upload.json';

/**
 * X (Twitter API v2) アダプタ。
 * 投稿は直接POST。メディアは v1.1 の3段階アップロード（INIT/APPEND/FINALIZE）。
 * トークンはユーザーコンテキストのOAuth2 Bearer（access_token）を使用。
 */
export class XAdapter implements SocialPlatformAdapter {
  readonly platform = 'x' as const;

  validateContent(content: PostContent): ValidationResult {
    // Xはタグも本文に含めるため、本文＋タグ合計で文字数チェック
    const text = this.buildText(content);
    return validateForPlatform('x', { ...content, text, tags: [], topicTag: undefined });
  }

  private buildText(content: PostContent): string {
    const tags = (content.tags ?? []).map((t) => (t.startsWith('#') ? t : `#${t}`));
    return [content.text, tags.join(' ')].filter(Boolean).join(' ');
  }

  private auth(account: Account): Record<string, string> {
    return { Authorization: `Bearer ${account.access_token}` };
  }

  /** メディアを3段階でアップロードしmedia_idを返す（画像のみ簡易対応） */
  private async uploadMedia(account: Account, url: string): Promise<string> {
    const headers = this.auth(account);
    const fileRes = await fetch(url);
    if (!fileRes.ok) throw new Error(`メディア取得失敗: ${url}`);
    const buf = Buffer.from(await fileRes.arrayBuffer());
    const mediaType = fileRes.headers.get('content-type') ?? 'image/jpeg';

    // INIT
    const init = await request<{ media_id_string: string }>(UPLOAD, {
      method: 'POST',
      headers,
      form: {
        command: 'INIT',
        total_bytes: String(buf.length),
        media_type: mediaType,
      },
    });
    const mediaId = init.media_id_string;

    // APPEND（5MBチャンク）
    const CHUNK = 5 * 1024 * 1024;
    let seg = 0;
    for (let off = 0; off < buf.length; off += CHUNK) {
      const chunk = buf.subarray(off, off + CHUNK);
      const fd = new FormData();
      fd.set('command', 'APPEND');
      fd.set('media_id', mediaId);
      fd.set('segment_index', String(seg));
      fd.set('media', new Blob([chunk]));
      const res = await fetch(UPLOAD, { method: 'POST', headers, body: fd });
      if (!res.ok) throw new Error(`APPEND失敗: ${await res.text()}`);
      seg++;
    }

    // FINALIZE
    await request(UPLOAD, {
      method: 'POST',
      headers,
      form: { command: 'FINALIZE', media_id: mediaId },
    });
    return mediaId;
  }

  async publish(account: Account, content: PostContent): Promise<PublishResult> {
    const body: Record<string, unknown> = { text: this.buildText(content) };

    const media = content.media ?? [];
    if (media.length > 0) {
      const ids: string[] = [];
      for (const m of media.slice(0, 4)) ids.push(await this.uploadMedia(account, m.url));
      body.media = { media_ids: ids };
    }

    const res = await request<{ data: { id: string } }>(`${BASE}/tweets`, {
      method: 'POST',
      headers: this.auth(account),
      json: body,
    });
    log.info(`投稿完了 id=${res.data.id}`);
    return {
      platformPostId: res.data.id,
      permalink: `https://x.com/${account.username ?? 'i'}/status/${res.data.id}`,
    };
  }

  async reply(account: Account, targetPostId: string, content: PostContent): Promise<PublishResult> {
    const res = await request<{ data: { id: string } }>(`${BASE}/tweets`, {
      method: 'POST',
      headers: this.auth(account),
      json: { text: this.buildText(content), reply: { in_reply_to_tweet_id: targetPostId } },
    });
    return { platformPostId: res.data.id };
  }

  async deletePost(account: Account, platformPostId: string): Promise<void> {
    await request(`${BASE}/tweets/${platformPostId}`, {
      method: 'DELETE',
      headers: this.auth(account),
    });
  }

  async getInsights(account: Account, platformPostId?: string): Promise<Insights> {
    if (!platformPostId) {
      // ユーザー全体のメトリクスはAPIプランに依存。公開フォロワー数のみ取得
      const res = await request<{ data?: { public_metrics?: Record<string, number> } }>(
        `${BASE}/users/${account.platform_user_id}`,
        { headers: this.auth(account), query: { 'user.fields': 'public_metrics' } },
      );
      return { metrics: res.data?.public_metrics ?? {}, fetchedAt: new Date().toISOString() };
    }
    const res = await request<{ data?: { public_metrics?: Record<string, number>; non_public_metrics?: Record<string, number> } }>(
      `${BASE}/tweets/${platformPostId}`,
      { headers: this.auth(account), query: { 'tweet.fields': 'public_metrics,non_public_metrics' } },
    );
    return {
      platformPostId,
      metrics: { ...res.data?.public_metrics, ...res.data?.non_public_metrics },
      fetchedAt: new Date().toISOString(),
    };
  }

  async getRateLimit(_account: Account): Promise<RateLimitStatus> {
    // Xはレスポンスヘッダでレート制限を返すため、ここでは静的に不明を返す
    return { postsRemaining: null, repliesRemaining: null, deletesRemaining: null };
  }
}
