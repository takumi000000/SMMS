# SNS Marketing System — アーキテクチャ

Instagram / X / Threads を **1つのソフトで完結**させる自律型SNSマーケティング運用システム。
「APIでできること」をすべてカバーすることを目的とする。

## 設計方針（確定事項）

| 項目 | 決定 |
| --- | --- |
| UI | Webダッシュボード（投稿作成・予約・分析を一元管理） |
| API接続 | Meta公式API直接（テスターモード／無料）+ X API v2 公式 |
| MVP機能 | ①予約投稿＋AI原稿生成 ②自動返信エンジン ③分析・インサイト |
| 運用規模 | 各SNS 1アカウント中心（ローカル運用） |
| 技術 | Node.js + TypeScript + Express + SQLite + Claude API |

## 全体構成

```
                    ┌──────────────────────────┐
                    │  Webダッシュボード (web/)  │
                    │  投稿作成 / 予約 / 分析    │
                    └────────────┬─────────────┘
                                 │ REST (JSON)
                    ┌────────────▼─────────────┐
                    │   Express API (src/)      │
                    │  routes / services        │
                    └────────────┬─────────────┘
        ┌────────────────────────┼────────────────────────┐
        │                        │                         │
 ┌──────▼──────┐        ┌────────▼────────┐       ┌────────▼────────┐
 │ Scheduler   │        │ ContentGenerator│       │ AutoReply       │
 │ (node-cron) │        │ (Claude API)    │       │ (Webhook受信)   │
 └──────┬──────┘        └─────────────────┘       └────────┬────────┘
        │                                                  │
        │            ┌──────────────────────┐              │
        └───────────▶│  Platform Adapters    │◀────────────┘
                     │  (共通インターフェース) │
                     ├──────────────────────┤
                     │ ThreadsAdapter        │
                     │ InstagramAdapter      │
                     │ XAdapter              │
                     └───────────┬──────────┘
                                 │ HTTPS
              ┌──────────────────┼──────────────────┐
       Threads Graph API   IG Graph API        X API v2
                                 │
                          ┌──────▼──────┐
                          │  SQLite DB   │ accounts / posts / analytics ...
                          └─────────────┘
```

## プラットフォーム抽象層（最重要）

各SNSの差異を `SocialPlatformAdapter` インターフェースに隠蔽し、上位サービス
（スケジューラ・ダッシュボード）はプラットフォームを意識せずに扱える。

```ts
interface SocialPlatformAdapter {
  platform: 'threads' | 'instagram' | 'x';
  validateContent(content): ValidationResult;   // 文字数・メディア要否など
  publish(account, content): Promise<PublishResult>;
  reply(account, targetId, content): Promise<PublishResult>;
  deletePost(account, postId): Promise<void>;
  getInsights(account, postId?): Promise<Insights>;
  getRateLimit(account): Promise<RateLimitStatus>;
}
```

## プラットフォーム別 仕様まとめ（レポートより）

| | Threads | Instagram | X |
| --- | --- | --- | --- |
| API料金 | 無料 | 無料 | 無料(月500)/$200 |
| 1日投稿上限 | 250 | 100 | 500/月(無料) |
| 文字数 | 500 | 2,200 | 280(有料25K) |
| メディア | 任意 | **必須** | 任意 |
| 投稿方式 | メディアコンテナ2段階(非同期) | メディアコンテナ2段階 | 直接/3段階アップロード |
| トークン | 60日(更新可) | 60日(更新可) | 無期限 |
| ハッシュタグ | **topic_tag 1個のみ** | 複数可 | 複数可 |
| DM API | なし | あり | あり(有料) |

### 投稿フロー上の注意点（実装に反映済み/予定）

- **メディアコンテナ方式（Threads/IG）**: `POST /me/threads`（コンテナ作成）→ ステータスを
  数秒間隔でポーリング → 完了後 `POST /me/threads_publish`。完了Webhookは無いためポーリング必須。
- **動的レート制限**: 投稿前に `GET /{user-id}/threads_publishing_limit` で quota を確認し、
  残量が少なければスケジューラが自動で遅延。
- **トークン寿命**: 短期(1h)→長期(60日)へ変換しDB保存。30日サイクルで `refresh_access_token` を自動実行。
  非公開アカウントの認可は90日で失効するため、期限前に再連携を促す。
- **メディアエラー対策**: 画像はJPEG/PNGへ強制変換（WebP不可）、公開URL必須、アスペクト比4:5〜1.91:1。
- **topic_tag制約**: 1投稿1個、1〜50文字、`.` `&` を除外。AI生成時にフォーマット制約で担保。
- **X**: メディアは3段階アップロード（INIT/APPEND/FINALIZE）。文字数280。
- **DM不可(Threads)**: 自動返信内で「InstagramのDMへ」と誘導するハイブリッド導線。

## ディレクトリ構成

```
src/
  config/        環境変数・定数（プラットフォーム仕様テーブル）
  db/            SQLite スキーマ・接続・初期化
  platforms/     アダプタ（types / threads / instagram / x / meta共通）
  auth/          OAuthフロー・トークン管理
  services/      contentGenerator / scheduler / analytics / autoReply
  routes/        REST エンドポイント
  webhooks/      Meta Webhook受信
  utils/         logger / http
  server.ts      エントリポイント
web/             ダッシュボード（静的SPA）
docs/            本ドキュメント
```

## 開発フェーズ

1. **フェーズ1（基盤）**: 構成・DB・config・プラットフォーム抽象層・Threadsアダプタ ← 現在地
2. **フェーズ2**: OAuth/トークン管理・Instagram/Xアダプタ
3. **フェーズ3**: 予約投稿スケジューラ + Claude原稿生成 + ダッシュボード
4. **フェーズ4**: Webhook自動返信エンジン
5. **フェーズ5**: 分析・インサイト集計
