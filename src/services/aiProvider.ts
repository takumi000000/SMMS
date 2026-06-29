import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config/index.js';
import { getSetting } from '../db/index.js';
import { codexGenerate, codexHealth } from './codexClient.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('ai');

export type AIProviderName = 'anthropic' | 'codex';

/** 現在選択中のプロバイダ（設定 > 環境変数の既定） */
export function currentProvider(): AIProviderName {
  const s = getSetting('ai_provider');
  if (s === 'anthropic' || s === 'codex') return s;
  return config.aiProviderDefault;
}

let _anthropic: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!config.anthropic.apiKey) throw new Error('ANTHROPIC_API_KEY が未設定です');
  if (!_anthropic) _anthropic = new Anthropic({ apiKey: config.anthropic.apiKey });
  return _anthropic;
}

export interface CompleteOptions {
  system: string;
  user: string;
  maxTokens?: number;
}

/**
 * 選択中のプロバイダでテキスト生成を実行する統一インターフェース。
 * コンテンツ生成・返信生成・傾向分析はすべてこれを経由する。
 */
export async function complete(opts: CompleteOptions): Promise<string> {
  const provider = currentProvider();
  if (provider === 'codex') {
    log.info('AIプロバイダ: codex app-server');
    return codexGenerate(opts.system, opts.user);
  }

  log.info(`AIプロバイダ: anthropic (${config.anthropic.contentModel})`);
  const res = await anthropic().messages.create({
    model: config.anthropic.contentModel,
    max_tokens: opts.maxTokens ?? 1500,
    system: opts.system,
    messages: [{ role: 'user', content: opts.user }],
  });
  const block = res.content.find((b) => b.type === 'text');
  return block && block.type === 'text' ? block.text : '';
}

/** 各プロバイダの利用可否ステータス（UI表示用） */
export async function providerStatus(): Promise<{
  current: AIProviderName;
  anthropic: { available: boolean };
  codex: { available: boolean; detail?: string };
}> {
  const codex = await codexHealth();
  return {
    current: currentProvider(),
    anthropic: { available: !!config.anthropic.apiKey },
    codex: { available: codex.ok, detail: codex.detail },
  };
}
