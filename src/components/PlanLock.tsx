import { useRef, useState } from 'react';
import { Lock } from 'lucide-react';

/**
 * Simple password gate for plan downloads (templates, PDFs, DXF, STEP, STL). It only keeps casual visitors
 * from downloading: the check runs in the browser, so it is not real protection. The password is stored as
 * a SHA-256 hash (override with the VITE_PLAN_PASSWORD_SHA256 env var, e.g. on Vercel); once entered it
 * holds for the browser tab's session.
 */
const DEFAULT_HASH = '28bd963611a03fe5f73dca7542b48f628e761b16571530800fab34cf4d82a5e9';
const PLAN_HASH = ((import.meta.env.VITE_PLAN_PASSWORD_SHA256 as string | undefined) || DEFAULT_HASH).trim().toLowerCase();
const SESSION_KEY = 'aerocad.plansUnlocked';

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

const isUnlocked = () => {
  try {
    return sessionStorage.getItem(SESSION_KEY) === PLAN_HASH;
  } catch {
    return false;
  }
};

/** Wraps download handlers: runs them right away once unlocked, otherwise asks for the password first. */
export function usePlanLock() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const pending = useRef<(() => unknown) | null>(null);

  const guard =
    <A extends unknown[]>(fn: (...args: A) => unknown) =>
    (...args: A) => {
      if (isUnlocked()) return void fn(...args);
      pending.current = () => fn(...args);
      setValue('');
      setError(false);
      setOpen(true);
    };

  const close = () => {
    setOpen(false);
    pending.current = null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((await sha256Hex(value.trim())) !== PLAN_HASH) {
      setError(true);
      return;
    }
    try {
      sessionStorage.setItem(SESSION_KEY, PLAN_HASH);
    } catch {
      /* private mode: ask again next time */
    }
    const run = pending.current;
    close();
    run?.();
  };

  const dialog = open ? (
    <div className="plan-lock-overlay" role="dialog" aria-label="Sandi download plan" onClick={close}>
      <form className="plan-lock-panel" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="plan-lock-title">
          <Lock size={15} /> Download Plan
        </div>
        <p className="plan-lock-text">Masukkan sandi untuk mengunduh plan dan template.</p>
        <input
          className={`plan-lock-input ${error ? 'error' : ''}`}
          type="password"
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(false);
          }}
          placeholder="Sandi"
        />
        {error && <div className="plan-lock-error">Sandi salah.</div>}
        <div className="plan-lock-actions">
          <button type="button" className="btn" onClick={close}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={!value.trim()}>
            Unduh
          </button>
        </div>
      </form>
    </div>
  ) : null;

  return { guard, dialog };
}
