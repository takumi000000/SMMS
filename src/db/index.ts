import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let _db: DatabaseSync | null = null;

/**
 * シングルトンのDB接続を返す。初回呼び出し時にスキーマを適用する。
 * ネイティブビルド不要な Node 標準の node:sqlite を使用。
 */
export function db(): DatabaseSync {
  if (_db) return _db;

  const path = resolve(config.dbPath);
  mkdirSync(dirname(path), { recursive: true });

  _db = new DatabaseSync(path);
  _db.exec('PRAGMA journal_mode = WAL');
  _db.exec('PRAGMA foreign_keys = ON');

  const schema = readFileSync(resolve(__dirname, 'schema.sql'), 'utf8');
  _db.exec(schema);

  return _db;
}

// ---- 設定ヘルパー（key-value） ----

export function getSetting(key: string): string | undefined {
  const row = db().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function getSettingJSON<T>(key: string, fallback: T): T {
  const v = getSetting(key);
  if (v === undefined) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: string): void {
  db()
    .prepare(
      `INSERT INTO settings(key, value, updated_at) VALUES(?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .run(key, value);
}

export function setSettingJSON(key: string, value: unknown): void {
  setSetting(key, JSON.stringify(value));
}
