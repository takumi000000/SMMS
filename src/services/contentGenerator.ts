import { PLATFORM_SPECS, type Platform } from '../config/index.js';
import type { PostContent } from '../platforms/types.js';
import { complete, currentProvider } from './aiProvider.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('content-gen');

export interface GenerateInput {
  /** 投稿テーマ・指示 */
  theme: string;
  platforms: Platform[];
  /** トーン（例: フレンドリー / 専門的 / カジュアル） */
  tone?: string;
  /** 追加文脈（商品情報・ブランドボイス等） */
  context?: string;
}

/** プラットフォーム別の制約文（システムプロンプトに注入） */
function platformRules(platform: Platform): string {
  const spec = PLATFORM_SPECS[platform];
  switch (platform) {
    case 'threads':
      return [
        `【Threads】最大${spec.maxChars}文字。`,
        '共感・失敗談など人間味のあるトーンを入れ、末尾は必ず「返信を促す問いかけ」で締める。',
        'topic_tag を必ず1つだけ抽出（1〜50文字、「.」「&」禁止、#は付けない）。',
        'tags は空配列にする（Threadsはtopic_tagのみ）。',
      ].join('\n');
    case 'instagram':
      return [
        `【Instagram】キャプション最大${spec.maxChars}文字。`,
        '視覚的な投稿前提で、行動を促すCTAを含める。',
        `関連ハッシュタグを5〜15個 tags に入れる（#は付けない）。topic_tag は使わない。`,
      ].join('\n');
    case 'x':
      return [
        `【X】本文＋ハッシュタグ合計で${spec.maxChars}文字以内（厳守）。`,
        '簡潔でインパクト重視。ハッシュタグは1〜3個まで tags に入れる。topic_tag は使わない。',
      ].join('\n');
  }
}

const SYSTEM = `あなたは複数SNSを運用するプロのソーシャルメディアマーケターです。
与えられたテーマから、各プラットフォームのアルゴリズムと文化に最適化した投稿原稿を作成します。
必ず指定のJSON形式のみで出力してください（前置き・説明文は禁止）。`;

interface GeneratedItem {
  text: string;
  topicTag?: string;
  tags?: string[];
}

/**
 * テーマから各プラットフォーム向けの投稿原稿を生成する。
 * 返り値は platform => PostContent のマップ。
 */
export async function generatePosts(input: GenerateInput): Promise<Record<string, PostContent>> {
  const rules = input.platforms.map((p) => platformRules(p)).join('\n\n');
  const schema = input.platforms
    .map((p) => `  "${p}": { "text": "本文", "topicTag": "${p === 'threads' ? '1つ' : 'null'}", "tags": [] }`)
    .join(',\n');

  const userMsg = [
    `# テーマ\n${input.theme}`,
    input.tone ? `# トーン\n${input.tone}` : '',
    input.context ? `# 追加文脈\n${input.context}` : '',
    `# 対象プラットフォームと制約\n${rules}`,
    `# 出力形式（このJSONのみ）\n{\n${schema}\n}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  log.info(`原稿生成 provider=${currentProvider()} platforms=${input.platforms.join(',')}`);

  const raw = (await complete({ system: SYSTEM, user: userMsg, maxTokens: 2000 })) || '{}';
  const json = extractJson(raw);

  const out: Record<string, PostContent> = {};
  for (const p of input.platforms) {
    const item = json[p] as GeneratedItem | undefined;
    if (!item) continue;
    out[p] = {
      text: item.text ?? '',
      topicTag: p === 'threads' ? sanitizeTopicTag(item.topicTag) : undefined,
      tags: p === 'threads' ? [] : (item.tags ?? []).map((t) => t.replace(/^#/, '')),
    };
  }
  return out;
}

/** topic_tag の制約（1〜50文字、「.」「&」除去）を強制 */
function sanitizeTopicTag(tag?: string): string | undefined {
  if (!tag || tag === 'null') return undefined;
  const cleaned = tag.replace(/^#/, '').replace(/[.&]/g, '').trim().slice(0, 50);
  return cleaned || undefined;
}

/** LLM出力からJSON部分を抽出（コードフェンス等を吸収） */
function extractJson(raw: string): Record<string, unknown> {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1]! : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1) return {};
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return {};
  }
}

/** 自動返信用: 受信テキストへの返信文を生成 */
export async function generateReply(opts: {
  platform: Platform;
  incomingText: string;
  persona?: string;
  knowledge?: string;
}): Promise<string> {
  const max = PLATFORM_SPECS[opts.platform].maxChars;
  const system = `あなたは${PLATFORM_SPECS[opts.platform].label}を運用するブランドの中の人です。
${opts.persona ?? '丁寧で親しみやすく、対話を活性化させるトーンで返信します。'}
返信は${max}文字以内。${opts.platform === 'threads' ? 'Threadsにはdmが無いため、必要時は「InstagramのDMへ」と案内します。' : ''}
返信本文のみを出力してください。`;

  const knowledge = opts.knowledge ? `\n\n# 参考ナレッジ\n${opts.knowledge}` : '';
  const text = await complete({
    system,
    user: `次のコメント/メンションに返信してください:\n「${opts.incomingText}」${knowledge}`,
    maxTokens: 600,
  });
  return text.trim().slice(0, max);
}
