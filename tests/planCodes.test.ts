import { describe, expect, it } from 'vitest';
import { handle, memoryStore, normCode, type CodeStore } from '../api/plan-codes.ts';

const call = async (store: CodeStore, body: unknown, admin = false) => {
  const res = await handle(
    new Request('http://x/api/plan-codes', {
      method: 'POST',
      headers: admin ? { authorization: 'Bearer s3cret' } : {},
      body: JSON.stringify(body),
    }),
    store,
    's3cret'
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

describe('plan download codes', () => {
  it('gives a friend exactly the quota, then refuses', async () => {
    const store = memoryStore();
    const made = await call(store, { action: 'create', name: 'Budi', quota: 3 }, true);
    expect(made.status).toBe(200);
    const code = made.body.code as string;
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // typed by hand: lower case, no dash
    const lefts = [];
    for (let i = 0; i < 3; i++) lefts.push((await call(store, { action: 'redeem', code: code.toLowerCase().replace('-', ' ') })).body.left);
    expect(lefts).toEqual([2, 1, 0]);
    const fourth = await call(store, { action: 'redeem', code });
    expect(fourth.status).toBe(403);
    expect(fourth.body.error).toBe('used_up');
    // top-up and list
    expect((await call(store, { action: 'topup', code, add: 2 }, true)).body.left).toBe(2);
    const list = await call(store, { action: 'list' }, true);
    expect(list.body.codes).toEqual([expect.objectContaining({ code, name: 'Budi', quota: 5, left: 2, used: 3 })]);
    expect((await call(store, { action: 'delete', code }, true)).status).toBe(200);
    expect((await call(store, { action: 'redeem', code })).status).toBe(404);
  });

  it('keeps admin actions behind the secret and rejects unknown codes', async () => {
    const store = memoryStore();
    expect((await call(store, { action: 'create' })).status).toBe(401);
    expect((await call(store, { action: 'list' })).status).toBe(401);
    expect((await call(store, { action: 'redeem', code: 'AAAA-BBBB' })).status).toBe(404);
    expect((await call(store, { action: 'redeem', code: 'nope' })).status).toBe(404);
    expect((await call(store, { action: 'create', quota: 0 }, true)).status).toBe(400);
    expect(normCode(' abcd-efgh ')).toBe('ABCD-EFGH');
    expect(normCode('ABCD-EFG0')).toBeNull();
  });
});
