/**
 * SNS Marketing System — Threads OAuth コールバック窓口（GAS Web App）
 *
 * 役割: ngrok/cloudflare の代わりに、無料・固定の公開HTTPS URLで Threads OAuth の
 *       コールバックを受け、code を 60日トークンへ交換して一時保存する。
 *       ローカル本体が ?action=claim でトークンを取りに来る（ワンタイム）。
 *
 * ★かんたん手順★
 *   ダッシュボードの「連携」タブで App ID/Secret を入れて「生成してダウンロード」すると、
 *   下の CONFIG が埋まった Code.gs が手に入ります。それを貼ればOK（Script Properties不要）。
 *   手動派は CONFIG を空のままにして、代わりに Script Properties に同名キーを設定してもOK。
 *
 * デプロイ: 「デプロイ > 新しいデプロイ > ウェブアプリ」
 *   - 次のユーザーとして実行: 自分
 *   - アクセスできるユーザー: 全員（匿名含む）
 */

// ★ここが自動生成で埋まります（手動の場合は空のままでも可）★
var CONFIG = {
  THREADS_APP_ID: '',
  THREADS_APP_SECRET: '',
  SHARED_SECRET: '',
  REDIRECT_URI: '' // 空ならデプロイURLを自動使用（通常は空のままでOK）
};

var TOKEN_TTL_MS = 10 * 60 * 1000; // 一時保存の有効期限（10分）

/** CONFIG > Script Properties の順で設定値を解決 */
function cfg(key) {
  if (CONFIG[key]) return CONFIG[key];
  return PropertiesService.getScriptProperties().getProperty(key) || '';
}

/** このWeb Appの公開URL（REDIRECT_URI未指定なら自動使用） */
function redirectUri() {
  return cfg('REDIRECT_URI') || ScriptApp.getService().getUrl();
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'claim') return handleClaim(p);
  if (p.code && p.state) return handleCallback(p);
  return htmlPage('SNS Marketing — Threads OAuth 窓口', 'このページはOAuthコールバック用です。');
}

function props() {
  return PropertiesService.getScriptProperties();
}

function handleCallback(p) {
  var appId = cfg('THREADS_APP_ID');
  var appSecret = cfg('THREADS_APP_SECRET');
  var redirect = redirectUri();

  if (!appId || !appSecret) {
    return htmlPage('設定不足', 'CONFIG（または Script Properties）に THREADS_APP_ID / THREADS_APP_SECRET を設定してください。');
  }

  try {
    // ① code → 短期トークン
    var shortRes = UrlFetchApp.fetch('https://graph.threads.net/oauth/access_token', {
      method: 'post',
      muteHttpExceptions: true,
      payload: {
        client_id: appId,
        client_secret: appSecret,
        grant_type: 'authorization_code',
        redirect_uri: redirect,
        code: p.code,
      },
    });
    var shortJson = JSON.parse(shortRes.getContentText());
    if (!shortJson.access_token) {
      return htmlPage('連携失敗', '短期トークン取得に失敗しました: ' + shortRes.getContentText());
    }

    // ② 短期 → 60日 長期トークン
    var longRes = UrlFetchApp.fetch(
      'https://graph.threads.net/access_token?grant_type=th_exchange_token' +
        '&client_secret=' + encodeURIComponent(appSecret) +
        '&access_token=' + encodeURIComponent(shortJson.access_token),
      { method: 'get', muteHttpExceptions: true }
    );
    var longJson = JSON.parse(longRes.getContentText());
    var accessToken = longJson.access_token || shortJson.access_token;
    var expiresIn = longJson.expires_in || 5184000;

    // ③ 数値のユーザーID と username を取得（user_idは必ず /me の id を使う）
    var username = '';
    var userId = shortJson.user_id || '';
    try {
      var meRes = UrlFetchApp.fetch(
        'https://graph.threads.net/v1.0/me?fields=id,username&access_token=' + encodeURIComponent(accessToken),
        { method: 'get', muteHttpExceptions: true }
      );
      var me = JSON.parse(meRes.getContentText()) || {};
      username = me.username || '';
      if (me.id) userId = me.id; // 数値ID（投稿APIで必要）を優先
    } catch (err) {}

    // ④ state をキーに一時保存（ローカルが claim で取りに来る）
    props().setProperty('tok_' + p.state, JSON.stringify({
      access_token: accessToken,
      expires_in: expiresIn,
      user_id: userId,
      username: username,
      ts: Date.now(),
    }));

    return htmlPage('連携処理が完了しました',
      'アプリ（ダッシュボード）に戻ってください。自動で取り込まれます。このタブは閉じて構いません。');
  } catch (err) {
    return htmlPage('連携失敗', String(err));
  }
}

function handleClaim(p) {
  var sharedSecret = cfg('SHARED_SECRET');
  if (!p.secret || p.secret !== sharedSecret) {
    return json({ error: 'unauthorized' });
  }
  if (!p.state) return json({ error: 'state required' });

  var sp = props();
  pruneOld(sp);

  var key = 'tok_' + p.state;
  var raw = sp.getProperty(key);
  if (!raw) return json({ pending: true });

  sp.deleteProperty(key); // ワンタイム
  var data = JSON.parse(raw);
  return json({
    access_token: data.access_token,
    expires_in: data.expires_in,
    user_id: data.user_id,
    username: data.username,
  });
}

/** 期限切れの一時トークンを掃除 */
function pruneOld(sp) {
  var all = sp.getProperties();
  var now = Date.now();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('tok_') === 0) {
      try {
        var d = JSON.parse(all[k]);
        if (!d.ts || now - d.ts > TOKEN_TTL_MS) sp.deleteProperty(k);
      } catch (e) {
        sp.deleteProperty(k);
      }
    }
  });
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function htmlPage(title, body) {
  var html =
    '<!doctype html><meta charset="utf-8"><title>' + title + '</title>' +
    '<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:560px;margin:60px auto;text-align:center;color:#1d1d1f">' +
    '<h2>' + title + '</h2><p style="color:#6e6e73;line-height:1.7">' + body + '</p></div>';
  return HtmlService.createHtmlOutput(html);
}
