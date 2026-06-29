import { randomBytes } from 'node:crypto';
import { db } from '../db/index.js';

/**
 * OAuthのstate（CSRF対策・フロー識別）をDBに保存/取得する共有ヘルパー。
 * 直接OAuth(auth.ts)とGAS経由OAuth(gasAuth.ts)の双方で使う。
 */
export function saveState(platform: string, verifier?: string): string {
  const state = randomBytes(16).toString('hex');
  db().prepare('INSERT INTO oauth_states(state, platform, verifier) VALUES(?,?,?)').run(state, platform, verifier ?? null);
  return state;
}

export function takeState(state: string): { platform: string; verifier: string | null } | undefined {
  const row = db().prepare('SELECT platform, verifier FROM oauth_states WHERE state = ?').get(state) as
    | { platform: string; verifier: string | null }
    | undefined;
  if (row) db().prepare('DELETE FROM oauth_states WHERE state = ?').run(state);
  return row;
}

/** stateの存在確認だけ（削除しない。ポーリング中の検証用） */
export function hasState(state: string): boolean {
  return !!db().prepare('SELECT 1 FROM oauth_states WHERE state = ?').get(state);
}
