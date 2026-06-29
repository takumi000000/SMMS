import { db } from '../db/index.js';
import { complete } from './aiProvider.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('analysis');

/**
 * 投稿の深い傾向分析。
 * 「何時の投稿が初動インプレッションが高いか」「どんな文言がリプ反応を生むか」を集計する。
 */

// プラットフォーム差を吸収する指標の正規化（別名を合算）
const METRIC_ALIASES = {
  views: ['views', 'impressions', 'impression_count', 'reach'],
  likes: ['likes', 'like_count'],
  replies: ['replies', 'comments', 'reply_count'],
  reposts: ['reposts', 'retweet_count', 'shares', 'repost_count'],
} as const;

function normalize(metrics: Record<string, number>, key: keyof typeof METRIC_ALIASES): number {
  let sum = 0;
  for (const alias of METRIC_ALIASES[key]) if (typeof metrics[alias] === 'number') sum += metrics[alias];
  return sum;
}

export interface PostFeatures {
  hasQuestion: boolean;
  hasEmoji: boolean;
  hasExclaim: boolean;
  hasCTA: boolean;
  hasTopicTag: boolean;
  hashtagCount: number;
  length: number;
  lengthBucket: '短文(〜50)' | '中文(51〜150)' | '長文(151〜)';
}

const CTA_WORDS = [
  '詳しく', 'プロフィール', 'リンク', 'フォロー', 'コメント', '教えて', 'どう思', 'いかが',
  'ぜひ', 'チェック', '保存', 'シェア', '質問', 'あなた', 'みなさん', 'どんな', '思いますか',
];

/** 本文から特徴を抽出 */
export function extractFeatures(text: string, hasTopicTag: boolean, hashtagCount: number): PostFeatures {
  const len = [...text].length;
  return {
    hasQuestion: /[?？]/.test(text),
    hasEmoji: /\p{Extended_Pictographic}/u.test(text),
    hasExclaim: /[!！]/.test(text),
    hasCTA: CTA_WORDS.some((w) => text.includes(w)),
    hasTopicTag,
    hashtagCount,
    length: len,
    lengthBucket: len <= 50 ? '短文(〜50)' : len <= 150 ? '中文(51〜150)' : '長文(151〜)',
  };
}

export interface PostAnalytics {
  postId: number;
  platform: string;
  platformPostId: string;
  text: string;
  publishedAt: string;
  hour: number;
  dow: number;
  initialViews: number;
  latestViews: number;
  likes: number;
  replies: number;
  reposts: number;
  /** リプ率 = リプ数 / 表示数（初動エンゲージメントの質） */
  replyRate: number;
  features: PostFeatures;
}

interface JoinedRow {
  post_id: number;
  platform: string;
  platform_post_id: string;
  content_text: string;
  topic_tag: string | null;
  tags_json: string;
  published_at: string;
}

/** 公開済み投稿 × インサイト履歴を結合し、分析用レコードを構築 */
export function buildPostAnalytics(): PostAnalytics[] {
  const rows = db()
    .prepare(
      `SELECT pt.post_id, pt.platform, pt.platform_post_id, pt.published_at,
              p.content_text, p.topic_tag, p.tags_json
       FROM post_targets pt
       JOIN posts p ON p.id = pt.post_id
       WHERE pt.status = 'published' AND pt.platform_post_id IS NOT NULL AND pt.published_at IS NOT NULL`,
    )
    .all() as unknown as JoinedRow[];

  const getHistory = db().prepare(
    'SELECT metrics_json, fetched_at FROM insights WHERE platform = ? AND platform_post_id = ? ORDER BY fetched_at ASC',
  );

  const out: PostAnalytics[] = [];
  for (const r of rows) {
    const snaps = getHistory.all(r.platform, r.platform_post_id) as unknown as Array<{ metrics_json: string; fetched_at: string }>;
    if (snaps.length === 0) continue;
    const first = JSON.parse(snaps[0]!.metrics_json) as Record<string, number>;
    const last = JSON.parse(snaps[snaps.length - 1]!.metrics_json) as Record<string, number>;

    const initialViews = normalize(first, 'views');
    const latestViews = normalize(last, 'views');
    const replies = normalize(last, 'replies');
    const tags = JSON.parse(r.tags_json) as string[];
    const published = new Date(r.published_at);

    out.push({
      postId: r.post_id,
      platform: r.platform,
      platformPostId: r.platform_post_id,
      text: r.content_text,
      publishedAt: r.published_at,
      hour: published.getHours(),
      dow: published.getDay(),
      initialViews,
      latestViews,
      likes: normalize(last, 'likes'),
      replies,
      reposts: normalize(last, 'reposts'),
      replyRate: latestViews > 0 ? replies / latestViews : 0,
      features: extractFeatures(r.content_text, !!r.topic_tag, tags.length),
    });
  }
  return out;
}

function avg(nums: number[]): number {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
}

export interface TrendReport {
  sampleSize: number;
  byHour: Array<{ hour: number; count: number; avgInitialViews: number }>;
  byDow: Array<{ dow: number; label: string; count: number; avgInitialViews: number }>;
  featureComparison: Array<{
    feature: string;
    withCount: number;
    withAvgReplies: number;
    withAvgReplyRate: number;
    withoutCount: number;
    withoutAvgReplies: number;
    lift: number; // (with - without) / without のリプ率改善率(%)
  }>;
  byLength: Array<{ bucket: string; count: number; avgReplies: number; avgReplyRate: number }>;
  bestHour: number | null;
  topReplyPosts: Array<{ text: string; replies: number; platform: string }>;
}

const DOW_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

/** 集計レポートを生成 */
export function computeTrends(): TrendReport {
  const data = buildPostAnalytics();

  // 時間帯別 初動インプレッション
  const byHour = Array.from({ length: 24 }, (_, h) => {
    const items = data.filter((d) => d.hour === h);
    return { hour: h, count: items.length, avgInitialViews: Math.round(avg(items.map((d) => d.initialViews))) };
  });
  const hoursWithData = byHour.filter((h) => h.count > 0);
  const bestHour = hoursWithData.length
    ? hoursWithData.reduce((a, b) => (b.avgInitialViews > a.avgInitialViews ? b : a)).hour
    : null;

  // 曜日別
  const byDow = Array.from({ length: 7 }, (_, w) => {
    const items = data.filter((d) => d.dow === w);
    return { dow: w, label: DOW_LABELS[w]!, count: items.length, avgInitialViews: Math.round(avg(items.map((d) => d.initialViews))) };
  });

  // 文言の特徴別 リプ反応（present vs absent）
  const boolFeatures: Array<{ key: keyof PostFeatures; label: string }> = [
    { key: 'hasQuestion', label: '問いかけ（？）あり' },
    { key: 'hasEmoji', label: '絵文字あり' },
    { key: 'hasExclaim', label: '感嘆符（！）あり' },
    { key: 'hasCTA', label: 'CTA語あり' },
    { key: 'hasTopicTag', label: 'トピックタグあり' },
  ];
  const featureComparison = boolFeatures.map((f) => {
    const withItems = data.filter((d) => d.features[f.key] === true);
    const withoutItems = data.filter((d) => d.features[f.key] === false);
    const withRate = avg(withItems.map((d) => d.replyRate));
    const withoutRate = avg(withoutItems.map((d) => d.replyRate));
    return {
      feature: f.label,
      withCount: withItems.length,
      withAvgReplies: +avg(withItems.map((d) => d.replies)).toFixed(1),
      withAvgReplyRate: +(withRate * 100).toFixed(2),
      withoutCount: withoutItems.length,
      withoutAvgReplies: +avg(withoutItems.map((d) => d.replies)).toFixed(1),
      lift: withoutRate > 0 ? +(((withRate - withoutRate) / withoutRate) * 100).toFixed(0) : 0,
    };
  });

  // 文字数バケット別
  const buckets = ['短文(〜50)', '中文(51〜150)', '長文(151〜)'];
  const byLength = buckets.map((b) => {
    const items = data.filter((d) => d.features.lengthBucket === b);
    return {
      bucket: b,
      count: items.length,
      avgReplies: +avg(items.map((d) => d.replies)).toFixed(1),
      avgReplyRate: +(avg(items.map((d) => d.replyRate)) * 100).toFixed(2),
    };
  });

  const topReplyPosts = [...data]
    .sort((a, b) => b.replies - a.replies)
    .slice(0, 5)
    .map((d) => ({ text: d.text, replies: d.replies, platform: d.platform }));

  return {
    sampleSize: data.length,
    byHour,
    byDow,
    featureComparison,
    byLength,
    bestHour,
    topReplyPosts,
  };
}

/**
 * 集計結果＋上位/下位投稿をAIに渡し、自然言語の傾向分析と次アクションを生成する。
 */
export async function aiTrendSummary(): Promise<string> {
  const report = computeTrends();
  if (report.sampleSize < 3) {
    return '分析に十分な公開データがありません（最低3件の公開済み投稿とインサイト取得が必要です）。投稿を公開し、しばらくしてから「最新取得」を実行してください。';
  }
  const data = buildPostAnalytics();
  const compact = data.map((d) => ({
    platform: d.platform,
    hour: d.hour,
    dow: DOW_LABELS[d.dow],
    initialViews: d.initialViews,
    replies: d.replies,
    replyRate: +(d.replyRate * 100).toFixed(2),
    features: {
      Q: d.features.hasQuestion,
      emoji: d.features.hasEmoji,
      CTA: d.features.hasCTA,
      len: d.features.length,
    },
    text: d.text.slice(0, 120),
  }));

  const prompt = `あなたはSNSグロース分析の専門家です。以下は公開済み投稿のパフォーマンスデータです。
「初動インプレッションが高い投稿時間帯」と「リプライ反応を生む文言の特徴」に焦点を当て、
データに基づく傾向と、明日から実行できる具体的な改善アクションを日本語で簡潔にまとめてください。
推測は断定せず、サンプル数が少ない点には注意を促してください。

# 集計サマリー
${JSON.stringify({ bestHour: report.bestHour, byHour: report.byHour.filter((h) => h.count), featureComparison: report.featureComparison, byLength: report.byLength }, null, 1)}

# 投稿データ（${compact.length}件）
${JSON.stringify(compact, null, 1)}

# 出力形式（各見出しは ## で始めること）
## 全体傾向（2〜3行）
## 投稿時間の最適化（箇条書き）
## 文言・コンテンツの傾向（箇条書き）
## 次のアクション（3つ）`;

  log.info(`AI傾向分析 sample=${report.sampleSize}`);
  return complete({ system: 'あなたはSNSグロース分析の専門家です。', user: prompt, maxTokens: 1500 });
}
