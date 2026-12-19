import React, { useState } from 'react';
import { Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';

/**
 * Owner panel (Studio Mode): download codes for friends, each with a quota of plan downloads. Talks to
 * /api/plan-codes with the admin secret (PLAN_ADMIN_SECRET on Vercel), kept in this browser's localStorage.
 */
type CodeRow = { code: string; name: string; quota: number; left: number; used: number; created: string };

const SECRET_KEY = 'aerocad.planAdminSecret';

const ERRORS: Record<string, string> = {
  unauthorized: 'Sandi admin salah.',
  not_configured: 'Server kode belum disiapkan (database Upstash belum tersambung).',
  network: 'Tidak bisa menghubungi server (di dev lokal /api tidak jalan; pakai situs Vercel).',
};

export const PlanCodesPanel: React.FC<{ onNotify?: (msg: string) => void }> = ({ onNotify }) => {
  const [secret, setSecret] = useState(() => localStorage.getItem(SECRET_KEY) ?? '');
  const [name, setName] = useState('');
  const [quota, setQuota] = useState(3);
  const [rows, setRows] = useState<CodeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch('/api/plan-codes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
        body: JSON.stringify(body),
      });
      const out = (await r.json().catch(() => ({ ok: false, error: 'network' }))) as Record<string, unknown>;
      if (!out.ok) {
        setError(ERRORS[String(out.error)] ?? `Gagal: ${String(out.error)}`);
        return null;
      }
      localStorage.setItem(SECRET_KEY, secret);
      return out;
    } catch {
      setError(ERRORS.network);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    const out = await call({ action: 'list' });
    if (out) setRows(out.codes as CodeRow[]);
  };

  const create = async () => {
    const out = await call({ action: 'create', name, quota });
    if (!out) return;
    const code = String(out.code);
    setName('');
    try {
      await navigator.clipboard.writeText(code);
      onNotify?.(`Kode ${code} (${quota}× download) dibuat dan disalin.`);
    } catch {
      onNotify?.(`Kode ${code} (${quota}× download) dibuat.`);
    }
    await refresh();
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      onNotify?.(`Kode ${code} disalin.`);
    } catch {
      onNotify?.('Gagal menyalin ke clipboard.');
    }
  };

  return (
    <div className="panel-section">
      <div className="section-header">
        <span className="section-title">
          <KeyRound size={12} style={{ display: 'inline', marginRight: 5 }} />
          Kode Download Teman
        </span>
        <button className="btn btn-sm" onClick={refresh} disabled={busy || !secret} title="Muat daftar kode">
          <RefreshCw size={12} />
        </button>
      </div>
      <input
        className="text-input"
        type="password"
        placeholder="Sandi admin (PLAN_ADMIN_SECRET)"
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        style={{ width: '100%', marginBottom: 6 }}
      />
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <input
          className="text-input"
          placeholder="Nama teman"
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={{ flex: 1, minWidth: 0 }}
        />
        <input
          className="text-input"
          type="number"
          min={1}
          max={100}
          value={quota}
          onChange={(e) => setQuota(Math.max(1, Math.min(100, Math.round(+e.target.value || 1))))}
          style={{ width: 56 }}
          title="Jatah download"
        />
        <button className="btn btn-sm btn-primary" onClick={create} disabled={busy || !secret} title="Buat kode baru">
          <Plus size={12} /> Buat
        </button>
      </div>
      {error && <div className="plan-lock-error" style={{ marginBottom: 6 }}>{error}</div>}
      {rows && rows.length === 0 && <div className="plan-codes-empty">Belum ada kode.</div>}
      {rows && rows.length > 0 && (
        <table className="plan-codes-table">
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className={r.left <= 0 ? 'used-up' : ''}>
                <td>
                  <code>{r.code}</code>
                  {r.name && <div className="plan-codes-name">{r.name}</div>}
                </td>
                <td title="Sisa / jatah">
                  {r.left}/{r.quota}
                </td>
                <td className="plan-codes-actions">
                  <button className="btn btn-sm" onClick={() => copy(r.code)} title="Salin kode">
                    <Copy size={11} />
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      const n = Math.round(Number(prompt(`Tambah berapa download untuk ${r.name || r.code}?`, '3')));
                      if (!(n >= 1 && n <= 100)) return;
                      if (await call({ action: 'topup', code: r.code, add: n })) await refresh();
                    }}
                    disabled={busy}
                    title="Tambah jatah download"
                  >
                    <Plus size={11} />
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      if (!confirm(`Hapus kode ${r.code}${r.name ? ` (${r.name})` : ''}?`)) return;
                      if (await call({ action: 'delete', code: r.code })) await refresh();
                    }}
                    disabled={busy}
                    title="Hapus kode"
                  >
                    <Trash2 size={11} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
