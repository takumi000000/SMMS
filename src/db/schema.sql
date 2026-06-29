-- ===========================================================================
-- SNS Marketing System スキーマ
-- ===========================================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 連携済みSNSアカウント（Threads/Instagram/X 各1件想定だが複数も可）
CREATE TABLE IF NOT EXISTS accounts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  platform         TEXT NOT NULL CHECK (platform IN ('threads','instagram','x')),
  username         TEXT,
  -- プラットフォーム側のユーザーID（Threads user id / IG business id / X user id）
  platform_user_id TEXT,
  access_token     TEXT,
  refresh_token    TEXT,
  -- アクセストークン失効予定時刻（ISO8601）
  token_expires_at TEXT,
  -- 非公開アカウントの認可失効（90日）など
  authorization_expires_at TEXT,
  scopes           TEXT,
  status           TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','expired','revoked','error')),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_platform_user
  ON accounts(platform, platform_user_id);

-- 投稿（プラットフォーム横断の論理投稿。実配信は post_targets 単位）
CREATE TABLE IF NOT EXISTS posts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','scheduled','publishing','published','failed','canceled')),
  content_text TEXT NOT NULL DEFAULT '',
  -- メディアのJSON配列: [{ "type":"image|video", "url":"https://..." }]
  media_json   TEXT NOT NULL DEFAULT '[]',
  topic_tag    TEXT,                 -- Threads用トピックタグ（1個）
  -- ハッシュタグ等（IG/X用）JSON配列
  tags_json    TEXT NOT NULL DEFAULT '[]',
  scheduled_at TEXT,                 -- 予約時刻（ISO8601, UTC）
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','ai')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 投稿のプラットフォーム別配信ターゲット
CREATE TABLE IF NOT EXISTS post_targets (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id          INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  platform         TEXT NOT NULL CHECK (platform IN ('threads','instagram','x')),
  account_id       INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','publishing','published','failed','skipped')),
  container_id     TEXT,             -- メディアコンテナID（Meta系）
  platform_post_id TEXT,             -- 公開後のプラットフォーム側投稿ID
  permalink        TEXT,
  error            TEXT,
  published_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_targets_post ON post_targets(post_id);

-- インサイト（投稿パフォーマンス）
CREATE TABLE IF NOT EXISTS insights (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  platform         TEXT NOT NULL,
  account_id       INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  platform_post_id TEXT,             -- NULLならアカウント全体のインサイト
  metrics_json     TEXT NOT NULL DEFAULT '{}',
  fetched_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_insights_post ON insights(platform, platform_post_id);

-- 自動返信ログ
CREATE TABLE IF NOT EXISTS reply_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  platform      TEXT NOT NULL,
  account_id    INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  trigger_type  TEXT NOT NULL,       -- mention / reply
  source_id     TEXT,                -- 元の投稿/メンションID
  incoming_text TEXT,
  reply_text    TEXT,
  reply_post_id TEXT,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','replied','skipped','failed')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 汎用設定（自動返信ON/OFF、ペルソナ、ナレッジなど）
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- OAuthのstate一時保管（CSRF対策）
CREATE TABLE IF NOT EXISTS oauth_states (
  state      TEXT PRIMARY KEY,
  platform   TEXT NOT NULL,
  -- PKCE code_verifier (X用)
  verifier   TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
