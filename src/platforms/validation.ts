import { PLATFORM_SPECS, type Platform } from '../config/index.js';
import type { PostContent, ValidationResult } from './types.js';

/**
 * プラットフォーム仕様テーブルに基づく共通バリデーション。
 * 文字数・メディア要否・タグ数・トピックタグ形式を検証する。
 */
export function validateForPlatform(platform: Platform, content: PostContent): ValidationResult {
  const spec = PLATFORM_SPECS[platform];
  const errors: string[] = [];
  const text = (content.text ?? '').trim();
  const media = content.media ?? [];

  // 文字数
  if (text.length > spec.maxChars) {
    errors.push(`${spec.label}: 本文が${spec.maxChars}文字を超えています（${text.length}文字）`);
  }

  // メディア必須（Instagram）
  if (spec.mediaRequired && media.length === 0) {
    errors.push(`${spec.label}: 画像または動画が必須です（テキストのみ不可）`);
  }

  // 本文もメディアも無い
  if (text.length === 0 && media.length === 0) {
    errors.push(`${spec.label}: 本文かメディアのいずれかが必要です`);
  }

  // トピックタグ（Threads）: 1個・1〜50文字・「.」「&」禁止
  if (content.topicTag) {
    const tag = content.topicTag.replace(/^#/, '');
    if (tag.length < 1 || tag.length > 50) {
      errors.push(`${spec.label}: トピックタグは1〜50文字にしてください`);
    }
    if (/[.&]/.test(tag)) {
      errors.push(`${spec.label}: トピックタグに「.」「&」は使用できません`);
    }
  }

  // タグ上限
  const tagCount = (content.tags?.length ?? 0) + (content.topicTag ? 1 : 0);
  if (tagCount > spec.maxTags) {
    errors.push(`${spec.label}: タグは最大${spec.maxTags}個までです（${tagCount}個指定）`);
  }

  return { ok: errors.length === 0, errors, normalized: content };
}
