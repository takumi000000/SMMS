# SNS Marketing System

Instagram / X / Threads を**1つのソフトで完結**させる自律型SNSマーケティング運用システム。
AI原稿生成・予約投稿・自動返信・分析を Web ダッシュボードから一元管理します。

> 📘 **初めての方へ**: ゼロから連携を完成させる詳細手順は
> **[docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md)** を順番に進めてください
> （Meta開発者登録 → GAS構築 → Threadsログインまで丁寧に解説）。

## 主な機能（MVP）

- ✍️ **AI原稿生成**: Claude で各SNSのアルゴリズムに最適化した原稿を自動生成
- 🚀 **予約/即時投稿**: Threads・Instagram・X へクロス投稿（メディアコンテナ方式・ポーリング対応）
  - **投稿モード選択**: 自動投稿（予約時刻に自動公開）／下書き（レビュー後に手動公開）を切替
- 🤖 **自動返信エンジン**: Webhook でメンション/リプライを検知し AI が自動返信
- 📊 **分析**: 投稿インサイト（views/likes/replies 等）の取得・集計、カレンダー、グラフ
- 🔍 **傾向分析（深掘り）**: 時間帯/曜日別の初動インプレッション、文言特徴（問いかけ・絵文字・CTA等）別のリプ反応、AIによる傾向サマリーと改善提案
- 🔗 **アカウント連携**: OAuth（Threads / Instagram / X）＋ テスターモード向け手動トークン登録
- 🎨 **モダンUI**: Appleライクなデザイン（Materialアイコン / ライト・ダーク切替 / 重厚なアニメーション）
- 🧠 **AIプロバイダ選択**: Claude API または **codex app-server**（ローカル）をUIから切替

## codex app-server を使う場合

Claude APIキーの代わりに、ローカルの `codex app-server` をAIバックエンドにできます。

```bash
# 別ターミナルで起動（ログイン済みのcodex CLIが必要）
npm run codex          # = codex app-server --listen ws://127.0.0.1:7888
```

起動後、ダッシュボードのAI原稿生成カードで「codex app-server」を選択すると、接続状態（接続OK/未起動）が
表示され、原稿生成・自動返信・AI傾向分析がcodex経由で実行されます。接続先は `.env` の
`CODEX_APP_SERVER_URL` で変更可能です。

## 動作要件

- **Node.js 22.5 以上（推奨: 24 LTS 以降）** — 標準モジュール `node:sqlite` を使用するため。
  ネイティブビルド（Python等）は不要で、`npm install` だけで動きます。
- OS: Windows / macOS / Linux いずれも可
- 利用（投稿）には各SNSのAPI設定が別途必要（[構築手順書](docs/SETUP-GUIDE.md) 参照）。
  設定前でもアプリ自体は起動し、ダッシュボードは表示されます。

## セットアップ

```bash
npm install          # 依存関係をインストール（ネイティブビルド不要）
cp .env.example .env # 環境変数を設定（ANTHROPIC_API_KEY など）。未設定でも起動は可能
npm run db:init      # DB初期化（任意。起動時にも自動作成）
npm run dev          # 開発起動（http://localhost:3000）
```

ブラウザで http://localhost:3000 を開くとダッシュボードが表示されます。
（Windowsで `npm install` 時に Python を要求された場合は、Node を 22.5 以上に更新してください。`better-sqlite3` ではなく標準の `node:sqlite` を使うため本来ビルドツールは不要です）

## 連携方法

### テスターモード（推奨・無料）
レポートの推奨どおり、Meta for Developers でアプリを「開発モード」にし、自分のアカウントを
テスターに登録して運用します。アプリ審査は不要です。

1. [Meta for Developers](https://developers.facebook.com/) でアプリ作成 → Threads/Instagram のユースケースを追加
2. 自分のアカウントを Threads テスター / IG ビジネスアカウントに登録
3. 長期アクセストークンを取得し、ダッシュボードの「手動連携」から登録
   （または `.env` を設定して「OAuthで連携」ボタンを使用）
4. X は [X Developer Portal](https://developer.x.com/) でアプリ作成 → OAuth2 設定

### Instagram OAuth（自動連携）
`.env` に `META_APP_ID` / `META_APP_SECRET` を設定し、ダッシュボードの「Instagramを連携 (OAuth)」を
クリックします。Facebookログイン経由で、連携中のFacebookページに紐づく **IGビジネス/クリエイター
アカウント**を自動検出し、ページアクセストークンとIGユーザーIDを保存します。
（事前にFacebookページとIGビジネスアカウントの連携が必要です）

### 傾向分析の使い方
1. 投稿を公開すると、毎時インサイトが自動取得され履歴が蓄積されます（初動→推移）。
2. 「🔍 傾向分析」タブで以下を確認:
   - **時間帯/曜日別の初動インプレッション**: いつ投稿すると初動が伸びるか
   - **文言特徴別のリプ反応**: 問いかけ・絵文字・CTA・トピックタグの有無でリプ率を比較（リフト%）
   - **🤖 AI傾向分析**: データを Claude が解析し、傾向と次アクションを自然文で提案

### GAS経由ログイン（推奨・トンネル不要）
ngrok/cloudflareを使わず、**Google Apps Script の無料・固定の公開HTTPS URL**でThreadsログインできます。
セットアップ手順は [gas/README.md](gas/README.md) を参照。

1. `gas/Code.gs` を新規GASプロジェクトに貼り、Script Properties（`THREADS_APP_ID`/`THREADS_APP_SECRET`/`SHARED_SECRET`/`REDIRECT_URI`）を設定して**ウェブアプリ**としてデプロイ
2. デプロイURL（`/exec`）をMetaのコールバックに登録
3. ダッシュボード「🔗 連携」→「GAS経由ログイン」にデプロイURLと共有シークレットを保存
4. ローカル `.env` に `THREADS_APP_ID` のみ設定（Secretは不要・GAS側のみ）
5. 「GASでThreadsログイン」→認可→**自動で取り込まれて連携完了**

> GASがコード→60日トークンへ交換し一時保存、ローカルが共有シークレット付きでポーリングして取り込みます。
> トークンは取得時に即削除（ワンタイム）。

### ngrokトンネル（アプリ内蔵・代替手段）
ThreadsのOAuthはコールバックがHTTPS必須です。ダッシュボードの「🔗 連携」タブ →「ngrokトンネル」から
操作できます（外部のngrok/cloudflaredを別途起動する必要はありません）。

1. [dashboard.ngrok.com](https://dashboard.ngrok.com/get-started/your-authtoken) で無料の authtoken を取得
2. 「連携」タブの **ngrok authtoken** に貼って「保存」
3. 「トンネル起動」をクリック → 公開HTTPS URLが割り当てられ、**OAuthコールバック/Webhookに自動採用**
4. 表示された `https://xxxx.ngrok-free.app/auth/threads/callback` を Meta アプリのコールバックURLに登録

> ngrok無料プランはトンネル再起動ごとにURLが変わります。URLが変わったらMeta側の登録も更新してください
>（固定ドメインを使う場合は `.env` 等でドメイン指定も可能）。

### Webhook（自動返信用）
公開URL（ngrokトンネルまたは `PUBLIC_BASE_URL`）配下の `/webhooks/meta` と検証トークンを
Meta 管理画面の Webhook に登録します。トンネル起動中は「自動返信」タブに表示される
WebhookエンドポイントURLが自動でトンネルURLに切り替わります。

## アーキテクチャ

詳細は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) を参照。

```
web/        ダッシュボード（静的SPA）
src/
  config/      プラットフォーム仕様テーブル・環境変数
  db/          SQLite スキーマ・リポジトリ
  platforms/   アダプタ（threads / instagram / x）+ 共通インターフェース
  auth/        — (routes/auth.ts に統合)
  services/    contentGenerator / publisher / scheduler / analytics / autoReply / tokenManager
  routes/      REST エンドポイント
  webhooks/    Meta Webhook 受信
```

## 技術仕様メモ（レポート反映）

- **メディアコンテナ方式**: コンテナ作成 → ステータスをポーリング → publish（完了Webhookが無いため）
- **動的レート制限**: 投稿前に `threads_publishing_limit` を確認し、残量0なら自動延期
- **トークン管理**: 60日トークンを30日サイクルで自動リフレッシュ（毎日4時）
- **topic_tag 制約**: Threads は1投稿1個・1〜50文字・`.` `&` 禁止を強制
- **DM 非対応(Threads)**: 自動返信内で Instagram DM へ誘導するハイブリッド導線

## 注意

- 本MVPはローカル運用・自分のアカウント中心を想定しています。
- 画像は公開URL必須（Threads/IG）。WebP は JPEG/PNG へ変換して渡してください。
