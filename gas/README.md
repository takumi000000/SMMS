# GAS を Threads OAuth コールバック窓口にする（ngrok/cloudflare 不要）

GAS の Web App は **無料・常時稼働・固定の公開HTTPS URL** を持つので、
これを Threads OAuth のコールバックに使えば、ローカルでトンネルを立てる必要がありません。

> 🚀 **かんたんルート（推奨）**: ダッシュボードの「連携」タブ →「GAS経由ログイン」→
> 「① GASコードを生成してダウンロード」で、App ID/Secret 埋め込み済みの `Code.gs` が手に入ります。
> これを使えば下記の **Script Properties 設定は不要**（共有シークレットも自動生成・自動保存）。
> 詳しい全体手順は [docs/SETUP-GUIDE.md](../docs/SETUP-GUIDE.md) を参照。
> 以下は手動で設定する場合の手順です。

## セットアップ手順（手動の場合）

### 1. GASプロジェクトを作成
1. [script.google.com](https://script.google.com/) で「新しいプロジェクト」
2. `Code.gs` の中身を、この `gas/Code.gs` の内容で置き換える
3. （任意）`appsscript.json` を表示する設定なら、本フォルダの内容に合わせる

### 2. Script Properties を設定
プロジェクト設定（⚙）→「スクリプト プロパティ」に以下を追加:

| キー | 値 |
| --- | --- |
| `THREADS_APP_ID` | Threads App ID |
| `THREADS_APP_SECRET` | Threads App Secret |
| `SHARED_SECRET` | 任意の秘密文字列（ローカルアプリと共有） |
| `REDIRECT_URI` | ←手順3で確定する `/exec` URL（あとで設定） |

### 3. ウェブアプリとしてデプロイ
1. 「デプロイ」→「新しいデプロイ」→種類「ウェブアプリ」
2. **次のユーザーとして実行: 自分** / **アクセスできるユーザー: 全員**
3. デプロイ → 表示される **ウェブアプリURL**（`https://script.google.com/macros/s/.../exec`）を控える
4. そのURLを Script Properties の `REDIRECT_URI` に設定（手順2の表）

### 4. Meta側にコールバックを登録
Meta開発者アプリ（Threads API）の「リダイレクトコールバックURL」に、手順3の **`/exec` URL を完全一致**で登録。

### 5. ローカルアプリ側
ダッシュボードの「🔗 連携」タブ →「GAS経由ログイン」カードで:
- **GASのデプロイURL**（`/exec`）と **SHARED_SECRET** を保存
- ローカル `.env` に `THREADS_APP_ID` を設定（Secretはローカル不要・GAS側のみ）
- 「GASでThreadsログイン」→ 認可 → 自動で取り込まれて連携完了

## 仕組み
```
ローカル「GASでログイン」→ Threads認可(redirect_uri=GAS/exec)
  → GAS: code→60日トークンへ交換しstateキーで一時保存→完了ページ
  → ローカルが ?action=claim&state&secret でポーリング→取得→アカウント登録
```
トークンは取得時に即削除（ワンタイム）、未取得分も10分で破棄されます。
