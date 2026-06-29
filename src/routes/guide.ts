import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

export const guideRouter = Router();

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = resolve(__dirname, '../../docs');

// 表示を許可するドキュメント（パストラバーサル防止のホワイトリスト）
const DOCS: Record<string, { file: string; title: string }> = {
  setup: { file: 'SETUP-GUIDE.md', title: '構築手順書' },
  architecture: { file: 'ARCHITECTURE.md', title: 'アーキテクチャ' },
};

marked.setOptions({ gfm: true, breaks: false });

function page(title: string, bodyHtml: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — SNS Marketing System</title>
<style>
:root{
  --bg:#fbfbfd;--surface:#fff;--text:#1d1d1f;--muted:#6e6e73;--border:rgba(0,0,0,.1);
  --primary:#0071e3;--inset:#f5f5f7;--accent:#0071e3;
}
@media (prefers-color-scheme: dark){:root{
  --bg:#0a0a0c;--surface:#161618;--text:#f5f5f7;--muted:#9b9ba3;--border:rgba(255,255,255,.12);
  --primary:#2997ff;--inset:#1c1c1f;--accent:#2997ff;
}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Hiragino Sans","Segoe UI",system-ui,sans-serif;
  line-height:1.8;font-size:15px;-webkit-font-smoothing:antialiased}
.topbar{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:14px;
  padding:14px 24px;background:color-mix(in srgb,var(--bg) 80%,transparent);
  backdrop-filter:saturate(180%) blur(20px);border-bottom:1px solid var(--border)}
.topbar a.back{color:var(--primary);text-decoration:none;font-weight:600;font-size:14px;white-space:nowrap}
.topbar h1{font-size:16px;margin:0;font-weight:600;letter-spacing:-.01em}
main{max-width:820px;margin:0 auto;padding:36px 24px 80px}
h1,h2,h3{letter-spacing:-.02em;line-height:1.35}
main>h1:first-child{font-size:30px;margin:.2em 0 .6em}
h2{font-size:22px;margin:1.8em 0 .6em;padding-top:1.2em;border-top:1px solid var(--border)}
h3{font-size:17px;margin:1.5em 0 .4em}
p{margin:.7em 0}
a{color:var(--accent)}
code{background:var(--inset);padding:2px 7px;border-radius:6px;font-size:.88em;
  font-family:"SF Mono",ui-monospace,Menlo,Consolas,monospace;word-break:break-word}
pre{background:var(--inset);border:1px solid var(--border);border-radius:12px;padding:16px 18px;
  overflow:auto;line-height:1.6}
pre code{background:none;padding:0;font-size:13px}
blockquote{margin:1.1em 0;padding:10px 18px;border-left:3px solid var(--primary);
  background:var(--inset);border-radius:0 10px 10px 0;color:var(--text)}
blockquote p{margin:.3em 0}
ul,ol{padding-left:1.4em}
li{margin:.35em 0}
table{border-collapse:collapse;width:100%;margin:1.2em 0;font-size:14px;display:block;overflow-x:auto}
th,td{border:1px solid var(--border);padding:9px 12px;text-align:left;vertical-align:top}
th{background:var(--inset);font-weight:600}
hr{border:none;border-top:1px solid var(--border);margin:2.4em 0}
strong{font-weight:600}
img{max-width:100%}
</style></head><body>
<div class="topbar"><a class="back" href="/">← ダッシュボード</a><h1>${title}</h1></div>
<main>${bodyHtml}</main>
</body></html>`;
}

/** /guide または /guide/:name で整形HTMLを返す */
function render(name: string, res: import('express').Response) {
  const doc = DOCS[name];
  if (!doc) {
    res.status(404).send('ドキュメントが見つかりません');
    return;
  }
  try {
    const md = readFileSync(resolve(DOCS_DIR, doc.file), 'utf8');
    const html = marked.parse(md) as string;
    res.type('html').send(page(doc.title, html));
  } catch (err) {
    res.status(500).send(`読み込み失敗: ${err instanceof Error ? err.message : String(err)}`);
  }
}

guideRouter.get('/', (_req, res) => render('setup', res));
guideRouter.get('/:name', (req, res) => render(req.params.name, res));
