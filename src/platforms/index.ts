import type { Platform } from '../config/index.js';
import { ThreadsAdapter } from './threads.js';
import { InstagramAdapter } from './instagram.js';
import { XAdapter } from './x.js';
import type { SocialPlatformAdapter } from './types.js';

const adapters: Record<Platform, SocialPlatformAdapter> = {
  threads: new ThreadsAdapter(),
  instagram: new InstagramAdapter(),
  x: new XAdapter(),
};

/** プラットフォーム名からアダプタを取得する */
export function getAdapter(platform: Platform): SocialPlatformAdapter {
  return adapters[platform];
}

export * from './types.js';
