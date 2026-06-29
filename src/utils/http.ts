/** API呼び出し用の薄いHTTPヘルパー。fetchをラップしてエラーを構造化する。 */

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    public url: string,
  ) {
    super(`API ${status} for ${url}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** JSONボディ。指定するとContent-Type: application/json を付与 */
  json?: unknown;
  /** application/x-www-form-urlencoded ボディ */
  form?: Record<string, string>;
  /** 任意の生ボディ */
  body?: BodyInit;
  /** クエリパラメータ */
  query?: Record<string, string | number | boolean | undefined>;
}

export async function request<T = unknown>(url: string, opts: RequestOptions = {}): Promise<T> {
  const u = new URL(url);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined) u.searchParams.set(k, String(v));
    }
  }

  const headers: Record<string, string> = { ...opts.headers };
  let body = opts.body;

  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(opts.form).toString();
  }

  const res = await fetch(u, { method: opts.method ?? 'GET', headers, body });

  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* テキストのまま */
  }

  if (!res.ok) throw new ApiError(res.status, parsed, u.toString());
  return parsed as T;
}

/** 指定ミリ秒待機（メディアコンテナのポーリング等で使用） */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
