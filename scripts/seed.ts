/** 動作確認用のダミーデータ投入スクリプト（開発用） */
import { db } from '../src/db/index.js';
import { upsertAccount } from '../src/db/accounts.js';
import { createPost } from '../src/db/posts.js';

const database = db();

// アカウント
const th = upsertAccount({ platform: 'threads', username: 'demo_th', platform_user_id: 'TH1', access_token: 'x' });
const x = upsertAccount({ platform: 'x', username: 'demo_x', platform_user_id: 'X1', access_token: 'x' });

const now = new Date();
function at(dayOffset: number, hour: number) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour, 0).toISOString();
}

// 未来の予約投稿（カレンダー確認用）
createPost({ text: '朝の挨拶投稿です☀️ 今日も一日がんばりましょう', topicTag: '朝活', scheduledAt: at(1, 7), targets: [{ platform: 'threads', accountId: th.id }] });
createPost({ text: '新商品のお知らせ🎉 詳しくはプロフィールへ', tags: ['新商品'], scheduledAt: at(2, 12), targets: [{ platform: 'x', accountId: x.id }] });
createPost({ text: '週末セール開催中！', scheduledAt: at(4, 19), targets: [{ platform: 'threads', accountId: th.id }, { platform: 'x', accountId: x.id }] });

let pidCounter = 0;
/** 公開済み投稿＋インサイト履歴(初動→成長の2スナップショット)を作る */
function seedPublished(opts: { dayOffset: number; hour: number; text: string; topicTag?: string; initialViews: number; finalReplies: number }) {
  const post = createPost({
    text: opts.text,
    topicTag: opts.topicTag,
    scheduledAt: at(opts.dayOffset, opts.hour),
    targets: [{ platform: 'threads', accountId: th.id }],
  });
  database.exec(`UPDATE posts SET status='published' WHERE id=${post.id}`);
  const publishedAt = at(opts.dayOffset, opts.hour);
  const pid = `th_post_${++pidCounter}`;
  const target = database.prepare('SELECT id FROM post_targets WHERE post_id=?').get(post.id) as { id: number };
  database
    .prepare("UPDATE post_targets SET status='published', platform_post_id=?, published_at=? WHERE id=?")
    .run(pid, publishedAt, target.id);

  // 初動スナップショット(+1h) と 成長スナップショット(+6h)
  const base = new Date(publishedAt).getTime();
  const snap1 = { views: opts.initialViews, likes: Math.round(opts.initialViews * 0.06), replies: Math.round(opts.finalReplies * 0.6) };
  const snap2 = { views: Math.round(opts.initialViews * 1.8), likes: Math.round(opts.initialViews * 0.1), replies: opts.finalReplies };
  database.prepare('INSERT INTO insights(platform, account_id, platform_post_id, metrics_json, fetched_at) VALUES(?,?,?,?,?)')
    .run('threads', th.id, pid, JSON.stringify(snap1), new Date(base + 3600_000).toISOString());
  database.prepare('INSERT INTO insights(platform, account_id, platform_post_id, metrics_json, fetched_at) VALUES(?,?,?,?,?)')
    .run('threads', th.id, pid, JSON.stringify(snap2), new Date(base + 6 * 3600_000).toISOString());
}

// 傾向が出るように設計: 7時・19時は初動高い／問いかけ・CTAありはリプ多い
seedPublished({ dayOffset: -7, hour: 7, text: 'みなさんは朝活してますか？☀️ 今日の目標を教えてください！', topicTag: '朝活', initialViews: 3000, finalReplies: 42 });
seedPublished({ dayOffset: -6, hour: 12, text: 'ランチタイムのお知らせです。本日のおすすめメニューを更新しました。', topicTag: 'ランチ', initialViews: 1500, finalReplies: 8 });
seedPublished({ dayOffset: -6, hour: 19, text: '今日の失敗談を共有します😅 みなさんはどう乗り越えていますか？コメントで教えて！', topicTag: '雑談', initialViews: 3600, finalReplies: 58 });
seedPublished({ dayOffset: -5, hour: 21, text: '本日も一日お疲れさまでした。明日もよろしくお願いします。', topicTag: 'お疲れ', initialViews: 1200, finalReplies: 5 });
seedPublished({ dayOffset: -4, hour: 9, text: '新機能をリリースしました🎉 詳しくはプロフィールのリンクから！', topicTag: 'お知らせ', initialViews: 2100, finalReplies: 18 });
seedPublished({ dayOffset: -3, hour: 19, text: 'あなたの好きな作業BGMは何ですか？🎧 ぜひシェアしてください！', topicTag: '雑談', initialViews: 3400, finalReplies: 51 });
seedPublished({ dayOffset: -2, hour: 12, text: '週次レポートを公開しました。今週のハイライトをまとめています。', topicTag: 'レポート', initialViews: 1600, finalReplies: 11 });
seedPublished({ dayOffset: -1, hour: 7, text: 'おはようございます😊 今日チャレンジしたいことを1つ教えてください！', topicTag: '朝活', initialViews: 2900, finalReplies: 39 });

console.log('seed 完了: 公開済み8件 + 予約3件');
