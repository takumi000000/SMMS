import 'dotenv/config';

/** プラットフォーム識別子 */
export type Platform = 'threads' | 'instagram' | 'x';
export const PLATFORMS: Platform[] = ['threads', 'instagram', 'x'];

/**
 * プラットフォームごとの仕様テーブル（レポートの比較表をコード化）。
 * バリデーションやレート制御の単一の真実の情報源として使う。
 */
export interface PlatformSpec {
  label: string;
  maxChars: number;
  /** 1日あたりの投稿上限（目安） */
  dailyPostLimit: number;
  /** メディア（画像/動画）が必須か */
  mediaRequired: boolean;
  /** ハッシュタグ/トピックタグの最大数（Threadsは1） */
  maxTags: number;
  /** メディアコンテナ方式（非同期2段階）か */
  usesMediaContainer: boolean;
  apiBase: string;
}

export const PLATFORM_SPECS: Record<Platform, PlatformSpec> = {
  threads: {
    label: 'Threads',
    maxChars: 500,
    dailyPostLimit: 250,
    mediaRequired: false,
    maxTags: 1,
    usesMediaContainer: true,
    apiBase: 'https://graph.threads.net',
  },
  instagram: {
    label: 'Instagram',
    maxChars: 2200,
    dailyPostLimit: 100,
    mediaRequired: true,
    maxTags: 30,
    usesMediaContainer: true,
    apiBase: 'https://graph.facebook.com/v21.0',
  },
  x: {
    label: 'X',
    maxChars: 280,
    dailyPostLimit: 500, // 無料プランは月500。日次換算の安全側目安
    mediaRequired: false,
    maxTags: 10,
    usesMediaContainer: false,
    apiBase: 'https://api.twitter.com/2',
  },
};

function required(name: string): string {
  const v = process.env[name];
  return v ?? '';
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',

  anthropic: {
    apiKey: required('ANTHROPIC_API_KEY'),
    contentModel: process.env.CONTENT_MODEL ?? 'claude-sonnet-4-6',
  },

  /** 既定のAIプロバイダ（anthropic | codex）。UIから上書き可能 */
  aiProviderDefault: (process.env.AI_PROVIDER ?? 'anthropic') as 'anthropic' | 'codex',

  /** codex app-server 連携（ローカルWebSocket） */
  codex: {
    url: process.env.CODEX_APP_SERVER_URL ?? 'ws://127.0.0.1:7888',
    model: process.env.CODEX_MODEL || null,
  },

  meta: {
    appId: required('META_APP_ID'),
    appSecret: required('META_APP_SECRET'),
    webhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? 'change-me',
  },

  threads: {
    appId: process.env.THREADS_APP_ID || required('META_APP_ID'),
    appSecret: process.env.THREADS_APP_SECRET || required('META_APP_SECRET'),
  },

  x: {
    clientId: required('X_CLIENT_ID'),
    clientSecret: required('X_CLIENT_SECRET'),
  },

  /** GAS をOAuthコールバック窓口に使う設定（UIからも保存可・settings優先） */
  gas: {
    oauthUrl: process.env.GAS_OAUTH_URL ?? '',
    sharedSecret: process.env.GAS_SHARED_SECRET ?? '',
  },

  media: {
    publicBaseUrl: process.env.MEDIA_PUBLIC_BASE_URL || (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000'),
  },

  /** ローカルDBの保存先 */
  dbPath: process.env.DB_PATH ?? './data/sns.sqlite',
} as const;

/** 起動時に必須設定が揃っているかを警告（落とさない：UIで案内するため） */
export function checkConfigWarnings(): string[] {
  const warnings: string[] = [];
  if (!config.anthropic.apiKey) warnings.push('ANTHROPIC_API_KEY 未設定（AI原稿生成が使えません）');
  if (!config.meta.appId) warnings.push('META_APP_ID 未設定（Threads/Instagram連携不可）');
  if (!config.x.clientId) warnings.push('X_CLIENT_ID 未設定（X連携不可）');
  return warnings;
}
