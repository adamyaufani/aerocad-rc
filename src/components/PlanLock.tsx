import { useRef, useState } from 'react';
import { Lock } from 'lucide-react';

/**
 * Gate for plan downloads (templates, PDFs, DXF, STEP, STL). Two ways in:
 * - the owner's password (checked in the browser against a SHA-256 hash, override with the
 *   VITE_PLAN_PASSWORD_SHA256 env var): unlimited for the tab's session;
 * - a friend's code with a download quota, checked and counted down by the server (/api/plan-codes): every
 *   download redeems one.
 * Files are still made in the browser, so this keeps casual visitors out; it is not real protection.
 */
const DEFAULT_HASH = '28bd963611a03fe5f73dca7542b48f628e761b16571530800fab34cf4d82a5e9';
const PLAN_HASH = ((import.meta.env.VITE_PLAN_PASSWORD_SHA256 as string | undefined) || DEFAULT_HASH).trim().toLowerCase();
const OWNER_KEY = 'aerocad.plansUnlocked';
const CODE_KEY = 'aerocad.planCode';
const CODE_RE = /^[A-Za-z0-9]{4}[\s-]?[A-Za-z0-9]{4}$/;

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

const session = {
  get: (k: string) => {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) sessionStorage.removeItem(k);
      else sessionStorage.setItem(k, v);
    } catch {
      /* private mode: ask again next time */
    }
  },
};

type Redeem = { ok: true; left: number } | { ok: false; error: string };

async function redeem(code: string): Promise<Redeem> {
  try {
    const r = await fetch('/api/plan-codes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'redeem', code }),
    });
    const out = (await r.json().catch(() => null)) as { ok?: boolean; left?: number; error?: string } | null;
    if (out?.ok) return { ok: true, left: out.left ?? 0 };
    return { ok: false, error: out?.error ?? 'server' };
  } catch {
    return { ok: false, error: 'network' };
  }
}

const ERRORS: Record<string, string> = {
  invalid: 'Kode tidak dikenal.',
  used_up: 'Jatah download kode ini sudah habis.',
  not_configured: 'Server kode belum disiapkan.',
  network: 'Tidak bisa menghubungi server. Coba lagi.',
  server: 'Server sedang bermasalah. Coba lagi.',
  password: 'Sandi atau kode salah.',
};

/** Wraps download handlers: runs them once a download is allowed, asking for a code or password first. */
export function usePlanLock(notify?: (msg: string) => void) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<(() => unknown) | null>(null);

  const ask = (run: () => unknown, err: string | null = null) => {
    pending.current = run;
    setValue('');
    setError(err);
    setOpen(true);
  };

  const done = (left: number) => notify?.(left > 0 ? `Sisa ${left} download untuk kode ini.` : 'Ini download terakhir untuk kode ini.');

  const guard =
    <A extends unknown[]>(fn: (...args: A) => unknown) =>
    async (...args: A) => {
      const run = () => fn(...args);
      if (session.get(OWNER_KEY) === PLAN_HASH) return void run();
      const code = session.get(CODE_KEY);
      if (!code) return ask(run);
      const r = await redeem(code);
      if (r.ok) {
        await run();
        done(r.left);
        return;
      }
      if (r.error === 'invalid' || r.error === 'used_up') session.set(CODE_KEY, null);
      ask(run, ERRORS[r.error] ?? ERRORS.server);
    };

  const close = () => {
    setOpen(false);
    pending.current = null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = value.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      if ((await sha256Hex(v)) === PLAN_HASH) {
        session.set(OWNER_KEY, PLAN_HASH);
        const run = pending.current;
        close();
        run?.();
        return;
      }
      if (!CODE_RE.test(v)) {
        setError(ERRORS.password);
        return;
      }
      const r = await redeem(v);
      if (!r.ok) {
        setError(ERRORS[r.error] ?? ERRORS.server);
        return;
      }
      session.set(CODE_KEY, v);
      const run = pending.current;
      close();
      await run?.();
      done(r.left);
    } finally {
      setBusy(false);
    }
  };

  const dialog = open ? (
    <div className="plan-lock-overlay" role="dialog" aria-label="Kode download plan" onClick={close}>
      <form className="plan-lock-panel" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="plan-lock-title">
          <Lock size={15} /> Download Plan
        </div>
        <p className="plan-lock-text">Masukkan kode download (mis. ABCD-EFGH) atau sandi untuk mengunduh plan dan template.</p>
        <input
          className={`plan-lock-input ${error ? 'error' : ''}`}
          type="password"
          autoFocus
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          placeholder="Kode atau sandi"
        />
        {error && <div className="plan-lock-error">{error}</div>}
        <div className="plan-lock-actions">
          <button type="button" className="btn" onClick={close}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={!value.trim() || busy}>
            {busy ? 'Memeriksa…' : 'Unduh'}
          </button>
        </div>
      </form>
    </div>
  ) : null;

  return { guard, dialog };
}
