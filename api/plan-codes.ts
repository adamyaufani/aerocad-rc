/**
 * Plan download codes (Vercel function, POST /api/plan-codes).
 *
 * The owner creates a code per friend with a download quota (say 3); every plan download in the app redeems
 * one. Codes live in Upstash Redis (Vercel Marketplace; env KV_REST_API_URL / KV_REST_API_TOKEN or
 * UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN). Admin actions need the PLAN_ADMIN_SECRET env var as
 * a Bearer token.
 *
 * Note: this only authorises the download, the files themselves are still made in the browser, so someone
 * who reads the app's code can get round it. Good enough to share with friends, not a paywall.
 *
 * Body: { action: 'redeem', code } → { ok, left } | { ok: false, error }
 *       { action: 'create', name?, quota? } (admin) → { ok, code }
 *       { action: 'list' } (admin) → { ok, codes: [{ code, name, quota, left, used, created }] }
 *       { action: 'delete', code } (admin) → { ok }
 *       { action: 'topup', code, add } (admin) → { ok, left }
 */

/** The few Redis commands the codes need. */
export interface CodeStore {
  /** Creates the code (false if it already exists). */
  create(code: string, fields: Record<string, string>): Promise<boolean>;
  get(code: string): Promise<Record<string, string> | null>;
  /** Takes one download: the downloads left after it, -1 when none were left, null for an unknown code. */
  take(code: string): Promise<number | null>;
  add(code: string, n: number): Promise<number | null>;
  remove(code: string): Promise<void>;
  all(): Promise<string[]>;
}

// No look-alike characters (0/O, 1/I/L), friendly to read out
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_QUOTA = 100;

export function newCode(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  const s = Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Codes are typed by hand: case and stray spaces or dashes don't matter. */
export function normCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 8 || [...s].some((ch) => !ALPHABET.includes(ch))) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function handle(req: Request, store: CodeStore, adminSecret: string | undefined): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  const action = body.action;

  if (action === 'redeem') {
    const code = normCode(body.code);
    if (!code) return json({ ok: false, error: 'invalid' }, 404);
    const left = await store.take(code);
    if (left === null) return json({ ok: false, error: 'invalid' }, 404);
    if (left < 0) return json({ ok: false, error: 'used_up', left: 0 }, 403);
    return json({ ok: true, left });
  }

  // Everything else is the owner's
  const auth = req.headers.get('authorization') ?? '';
  if (!adminSecret || auth !== `Bearer ${adminSecret}`) return json({ ok: false, error: 'unauthorized' }, 401);

  if (action === 'create') {
    const quota = Math.round(Number(body.quota ?? 3));
    if (!(quota >= 1 && quota <= MAX_QUOTA)) return json({ ok: false, error: 'quota' }, 400);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    for (let tries = 0; tries < 5; tries++) {
      const code = newCode();
      const fields = { name, quota: String(quota), left: String(quota), used: '0', created: new Date().toISOString() };
      if (await store.create(code, fields)) return json({ ok: true, code, ...fields });
    }
    return json({ ok: false, error: 'collision' }, 500);
  }
  if (action === 'list') {
    const codes = await store.all();
    const rows = await Promise.all(codes.map(async (code) => ({ code, f: await store.get(code) })));
    return json({
      ok: true,
      codes: rows
        .filter((r) => r.f)
        .map(({ code, f }) => ({ code, name: f!.name ?? '', quota: +f!.quota, left: +f!.left, used: +f!.used, created: f!.created }))
        .sort((a, b) => (a.created < b.created ? 1 : -1)),
    });
  }
  if (action === 'delete') {
    const code = normCode(body.code);
    if (!code) return json({ ok: false, error: 'invalid' }, 404);
    await store.remove(code);
    return json({ ok: true });
  }
  if (action === 'topup') {
    const code = normCode(body.code);
    const n = Math.round(Number(body.add));
    if (!code || !(n >= 1 && n <= MAX_QUOTA)) return json({ ok: false, error: 'bad_request' }, 400);
    const left = await store.add(code, n);
    return left === null ? json({ ok: false, error: 'invalid' }, 404) : json({ ok: true, left });
  }
  return json({ ok: false, error: 'action' }, 400);
}

/** In-memory store: tests and the local dev server (Vite doesn't run /api). */
export function memoryStore(): CodeStore {
  const m = new Map<string, Record<string, string>>();
  return {
    async create(code, fields) {
      if (m.has(code)) return false;
      m.set(code, { ...fields });
      return true;
    },
    async get(code) {
      return m.get(code) ?? null;
    },
    async take(code) {
      const f = m.get(code);
      if (!f) return null;
      if (+f.left <= 0) return -1;
      f.left = String(+f.left - 1);
      f.used = String(+f.used + 1);
      return +f.left;
    },
    async add(code, n) {
      const f = m.get(code);
      if (!f) return null;
      f.quota = String(+f.quota + n);
      f.left = String(+f.left + n);
      return +f.left;
    },
    async remove(code) {
      m.delete(code);
    },
    async all() {
      return [...m.keys()];
    },
  };
}

// Atomic in Redis: check and decrement in one step, so two clicks can't both take the last download
const TAKE_LUA = `local v = redis.call('HGET', KEYS[1], 'left')
if not v then return -2 end
v = tonumber(v)
if v <= 0 then return -1 end
redis.call('HINCRBY', KEYS[1], 'used', 1)
return redis.call('HINCRBY', KEYS[1], 'left', -1)`;
const ADD_LUA = `if redis.call('EXISTS', KEYS[1]) == 0 then return -2 end
redis.call('HINCRBY', KEYS[1], 'quota', ARGV[1])
return redis.call('HINCRBY', KEYS[1], 'left', ARGV[1])`;
const CREATE_LUA = `if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], unpack(ARGV))
return 1`;

/** Upstash Redis over its REST API (no client library needed). */
export function upstashStore(url: string, token: string): CodeStore {
  const cmd = async (...args: (string | number)[]): Promise<unknown> => {
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    const out = (await r.json()) as { result?: unknown; error?: string };
    if (!r.ok || out.error) throw new Error(out.error ?? `redis ${r.status}`);
    return out.result;
  };
  const key = (code: string) => `plancode:${code}`;
  return {
    async create(code, fields) {
      const ok = (await cmd('EVAL', CREATE_LUA, 1, key(code), ...Object.entries(fields).flat())) === 1;
      if (ok) await cmd('SADD', 'plancodes', code);
      return ok;
    },
    async get(code) {
      const flat = (await cmd('HGETALL', key(code))) as string[] | null;
      if (!flat || flat.length === 0) return null;
      const o: Record<string, string> = {};
      for (let i = 0; i < flat.length; i += 2) o[flat[i]] = flat[i + 1];
      return o;
    },
    async take(code) {
      const v = Number(await cmd('EVAL', TAKE_LUA, 1, key(code)));
      return v === -2 ? null : v;
    },
    async add(code, n) {
      const v = Number(await cmd('EVAL', ADD_LUA, 1, key(code), n));
      return v === -2 ? null : v;
    },
    async remove(code) {
      await cmd('DEL', key(code));
      await cmd('SREM', 'plancodes', code);
    },
    async all() {
      return ((await cmd('SMEMBERS', 'plancodes')) as string[]) ?? [];
    },
  };
}

export async function POST(req: Request): Promise<Response> {
  const env = process.env;
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    return await handle(req, upstashStore(url, token), env.PLAN_ADMIN_SECRET);
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: 'server' }, 500);
  }
}
