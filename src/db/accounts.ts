import { db } from './index.js';
import type { Platform } from '../config/index.js';
import type { Account } from '../platforms/types.js';

/** アカウントのCRUDヘルパー */

export function listAccounts(): Account[] {
  return db().prepare('SELECT * FROM accounts ORDER BY platform').all() as unknown as Account[];
}

export function getAccount(id: number): Account | undefined {
  return db().prepare('SELECT * FROM accounts WHERE id = ?').get(id) as unknown as Account | undefined;
}

export function getAccountByPlatform(platform: Platform): Account | undefined {
  return db()
    .prepare("SELECT * FROM accounts WHERE platform = ? AND status = 'connected' ORDER BY id DESC LIMIT 1")
    .get(platform) as unknown as Account | undefined;
}

export interface UpsertAccountInput {
  platform: Platform;
  username?: string | null;
  platform_user_id?: string | null;
  access_token?: string | null;
  refresh_token?: string | null;
  token_expires_at?: string | null;
  authorization_expires_at?: string | null;
  scopes?: string | null;
}

/** platform + platform_user_id をキーにupsert */
export function upsertAccount(input: UpsertAccountInput): Account {
  const existing = input.platform_user_id
    ? (db()
        .prepare('SELECT * FROM accounts WHERE platform = ? AND platform_user_id = ?')
        .get(input.platform, input.platform_user_id) as unknown as Account | undefined)
    : undefined;

  if (existing) {
    db()
      .prepare(
        `UPDATE accounts SET username=COALESCE(?,username), access_token=COALESCE(?,access_token),
          refresh_token=COALESCE(?,refresh_token), token_expires_at=COALESCE(?,token_expires_at),
          authorization_expires_at=COALESCE(?,authorization_expires_at), scopes=COALESCE(?,scopes),
          status='connected', updated_at=datetime('now') WHERE id=?`,
      )
      .run(
        input.username ?? null,
        input.access_token ?? null,
        input.refresh_token ?? null,
        input.token_expires_at ?? null,
        input.authorization_expires_at ?? null,
        input.scopes ?? null,
        existing.id,
      );
    return getAccount(existing.id)!;
  }

  const info = db()
    .prepare(
      `INSERT INTO accounts(platform, username, platform_user_id, access_token, refresh_token,
        token_expires_at, authorization_expires_at, scopes)
       VALUES(?,?,?,?,?,?,?,?)`,
    )
    .run(
      input.platform,
      input.username ?? null,
      input.platform_user_id ?? null,
      input.access_token ?? null,
      input.refresh_token ?? null,
      input.token_expires_at ?? null,
      input.authorization_expires_at ?? null,
      input.scopes ?? null,
    );
  return getAccount(Number(info.lastInsertRowid))!;
}

export function updateAccountTokens(
  id: number,
  fields: { access_token?: string; token_expires_at?: string; status?: Account['status'] },
): void {
  db()
    .prepare(
      `UPDATE accounts SET access_token=COALESCE(?,access_token),
        token_expires_at=COALESCE(?,token_expires_at), status=COALESCE(?,status),
        updated_at=datetime('now') WHERE id=?`,
    )
    .run(fields.access_token ?? null, fields.token_expires_at ?? null, fields.status ?? null, id);
}

export function deleteAccount(id: number): void {
  db().prepare('DELETE FROM accounts WHERE id = ?').run(id);
}
