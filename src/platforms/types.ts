import type { Platform } from '../config/index.js';

/** DB上のアカウント行に対応する型 */
export interface Account {
  id: number;
  platform: Platform;
  username: string | null;
  platform_user_id: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  authorization_expires_at: string | null;
  scopes: string | null;
  status: 'connected' | 'expired' | 'revoked' | 'error';
  created_at: string;
  updated_at: string;
}

export interface MediaItem {
  type: 'image' | 'video';
  url: string;
}

/** プラットフォーム横断の投稿コンテンツ */
export interface PostContent {
  text: string;
  media?: MediaItem[];
  /** Threads用トピックタグ（1個） */
  topicTag?: string;
  /** IG/X用ハッシュタグ等 */
  tags?: string[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  /** 自動補正後のコンテンツ（文字数トリム等） */
  normalized?: PostContent;
}

export interface PublishResult {
  platformPostId: string;
  permalink?: string;
  containerId?: string;
}

export interface InsightMetrics {
  /** 取得できた指標を任意のキーで格納（views, likes, replies, reposts, quotes, impressions...） */
  [metric: string]: number;
}

export interface Insights {
  platformPostId?: string;
  metrics: InsightMetrics;
  fetchedAt: string;
}

export interface RateLimitStatus {
  /** 残り投稿可能数（不明ならnull） */
  postsRemaining: number | null;
  /** 残り返信可能数 */
  repliesRemaining: number | null;
  /** 残り削除可能数 */
  deletesRemaining: number | null;
  raw?: unknown;
}

/**
 * 全プラットフォーム共通アダプタインターフェース。
 * 上位サービスはこのインターフェースだけを通してSNSを操作する。
 */
export interface SocialPlatformAdapter {
  readonly platform: Platform;

  /** 文字数・メディア要否・タグ数などを検証し、必要なら正規化する */
  validateContent(content: PostContent): ValidationResult;

  /** 投稿を公開する（メディアコンテナのポーリング等は内部で吸収） */
  publish(account: Account, content: PostContent): Promise<PublishResult>;

  /** 指定投稿への返信を公開する */
  reply(account: Account, targetPostId: string, content: PostContent): Promise<PublishResult>;

  /** 投稿を削除する */
  deletePost(account: Account, platformPostId: string): Promise<void>;

  /** インサイトを取得する（postId省略時はアカウント全体） */
  getInsights(account: Account, platformPostId?: string): Promise<Insights>;

  /** 動的レート制限の現状を取得する */
  getRateLimit(account: Account): Promise<RateLimitStatus>;

  /** トークンの有効性を最小権限で確認する（診断用・任意実装） */
  verifyToken?(account: Account): Promise<{ ok: boolean; detail: string; username?: string }>;
}
