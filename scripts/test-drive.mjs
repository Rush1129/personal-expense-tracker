import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { createGoogleVault, fromDriveKey, createVault, decrypt, encrypt, unlockVault } from '../src/drive/crypto.js';
import { driveClient, protectAccess, resumeDrive } from '../src/drive/google.js';
import { resolveClientId } from '../src/drive/clientId.js';
import { openStore, resumeStore } from '../src/drive/store.js';
import { groupByDate } from '../src/utils.js';
import { edit, merge, visible } from '../src/drive/records.js';

const pass = 'test spaces and एक दो तीन';
const { vault, recovery } = await createVault('sub-A', pass);
const tx = { type: 'expense', amount: 512, category: 'food', description: 'चाय at the station', date: '2026-06-02T06:01:00Z' };
function memory() {
  let stored;
  return {
    read: async () => structuredClone(stored),
    commit: async (previous, next) => {
      if (previous?.revision !== stored?.revision) throw new Error('stale cache');
      stored = structuredClone(next);
    },
    close() {},
  };
}

test('SpendWise production domains share a client without enabling other origins', () => {
  const current = 'https://spendwise-mint.vercel.app';
  const original = resolveClientId('https://mycashbook-red.vercel.app');
  assert.match(original, /^980508166671-.*\.apps\.googleusercontent\.com$/);
  assert.equal(resolveClientId(current), original);
  assert.equal(resolveClientId(current, '  '), original);
  assert.equal(resolveClientId(current, ' override '), 'override');
  assert.equal(resolveClientId('http://localhost:5173', 'dev'), 'dev');
  for (const origin of ['http://spendwise-mint.vercel.app', current + '.example.org',
    'https://spendwise-preview.vercel.app', 'http://localhost:5173']) {
    assert.equal(resolveClientId(origin), '');
  }
});

test('calendar days and times are chronological without mutating the input', () => {
  const rows = [
    '2026-12-15T18:10:00', '2026-12-02T13:50:00', '2026-11-30T23:59:00',
    '2026-12-15T09:05:00', '2026-12-01T00:01:00',
  ].map((date, id) => ({ date: new Date(date).toISOString(), id }));
  assert.deepEqual(groupByDate(rows).map(g => g.transactions.map(t => t.id)), [[2], [4], [1], [3, 0]]);
  assert.deepEqual(rows.map(t => t.id), [0, 1, 2, 3, 4]);
  assert.deepEqual(groupByDate([]), []);
});

test('restore requires the matching device key and preserves unsynced edits, even with no Drive grant', async () => {
  const cache = memory();
  const session = { cache, sub: vault.sub, clientId: 'web' };
  assert.equal(await resumeStore(session), null);
  const db = await openStore({ vault, cache });
  const added = await db.addTransaction(tx);
  db.close();
  const original = await cache.read();
  const device = { id: vault.header.id, key: vault.key };
  cache.device = async header => header.id === device.id ? structuredClone(device) : null;
  const restored = await resumeStore(session);
  assert.deepEqual(await restored.getCachedTransactions(), [added]);
  assert.equal(restored.status().dirty, true);
  assert.equal(restored.status().connected, false);
  restored.close();
  await assert.rejects(resumeStore({ ...session, sub: 'different-user' }));
  device.id = 'different-vault';
  assert.equal(await resumeStore(session), null);
  cache.device = async () => null; // explicitly signed out
  assert.equal(await resumeStore(session), null);
  assert.deepEqual(await cache.read(), original);
});

test('sync reuses only valid encrypted access for this Google client and subject, without extending expiry', async (t) => {
  const expiresAt = Date.now() + 60000;
  const access = structuredClone(await protectAccess('web', vault.sub, 'test-only-access', expiresAt));
  assert.equal(access.key.extractable, false);
  assert.equal(JSON.stringify(access).includes('test-only-access'), false);
  assert.equal(await resumeDrive('web', 'wrong', access), null);
  assert.equal(await resumeDrive('other-web', vault.sub, access), null);
  assert.equal(await resumeDrive('web', vault.sub, { ...access, expiresAt: expiresAt + 60000 }), null);
  assert.equal(await resumeDrive('web', vault.sub, await protectAccess('web', vault.sub, 'old', Date.now()-1)), null);
  const api = await resumeDrive('web', vault.sub, access);
  assert.equal(api.expiresAt, expiresAt);
  const cache = memory();
  const local = await openStore({ vault, cache });
  await local.addTransaction(tx);
  local.close();
  cache.device = async () => ({ key: vault.key, access });
  let invalidated = false;
  cache.updateAccess = async (id, value, expiry) => {
    invalidated = id === vault.header.id && value === null && expiry === expiresAt;
  };
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer test-only-access');
    return new Response('', { status: 401 });
  });
  const restored = await resumeStore({ sub: vault.sub, cache, clientId: 'web' });
  assert.equal(restored.status().connected, true);
  assert.equal((await restored.getAllTransactions()).length, 1);
  assert.equal(invalidated, true);
  assert.equal(restored.status().connected, false);
  assert.equal(restored.status().dirty, true);
  restored.close();
});

function transport() {
  const files = new Map();
  return {
    valid: () => true,
    list: async () => [...files.values()].map(({ id, version, name }) => ({ id, version, name })),
    read: async (id) => structuredClone(files.get(id).data),
    write: async (device, data, id = crypto.randomUUID()) => {
      const version = String(Number(files.get(id)?.version ?? 0) + 1);
      files.set(id, { id, version, name: `spendwise-v1-${device}.json`, data: structuredClone(data) });
      return { id, version };
    },
  };
}

test('reopening an unchanged Drive snapshot leaves the other tab able to save', async () => {
  const cache = memory();
  const api = transport();
  const first = await openStore({ vault, cache, api });
  await first.addTransaction(tx);
  await first.getAllTransactions();
  const local = await cache.read();
  const second = await openStore({ vault, cache, api, local });
  assert.equal((await second.getAllTransactions()).length, 1);
  assert.equal((await cache.read()).revision, local.revision);
  await first.addTransaction({ ...tx, amount: 42 });
  assert.equal((await first.getCachedTransactions()).length, 2);
  first.close();
  second.close();
});

test('passphrase and recovery unlock, wrong account or secret fails, tampering fails', async () => {
  const envelope = await encrypt(vault, [tx]);
  const other = await encrypt(vault, [tx]);
  assert.notEqual(envelope.payload.iv, other.payload.iv);
  for (const secret of [pass, recovery]) {
    const restored = await unlockVault('sub-A', envelope.header, secret);
    assert.deepEqual(await decrypt(restored, envelope), [tx]);
  }
  await assert.rejects(unlockVault('sub-A', vault.header, 'wrong password'));
  await assert.rejects(unlockVault('sub-B', vault.header, pass));
  envelope.payload.iv = other.payload.iv;
  await assert.rejects(decrypt(vault, envelope));
});

test('offline expense, edit, undo, lock, reopen and encrypted backup', async () => {
  const cache = memory();
  const db = await openStore({ vault, cache });
  const row = await db.addTransaction(tx);
  const updated = await db.updateTransaction(row.id, { amount: 42 });
  assert.equal(updated.amount, 42);
  const backup = await db.exportAllData();
  for (const value of [backup, JSON.stringify(await cache.read())]) {
    for (const plain of [tx.description, pass, recovery, '"amount"', '"category"']) assert(!value.includes(plain));
  }
  const removed = await db.deleteTransaction(row.id);
  assert.equal((await db.getCachedTransactions()).length, 0);
  await db.restoreTransaction(removed);
  db.close();
  await assert.rejects(db.addTransaction(tx));
  const reopened = await openStore({ vault, cache, local: await cache.read() });
  assert.equal((await reopened.getCachedTransactions())[0].amount, 42);
  assert.equal(reopened.status().dirty, true);
  await reopened.deleteTransaction(row.id);
  assert.equal(await reopened.importAllData(backup), 1);
  assert.equal(await reopened.importAllData(backup), 0);
  reopened.close();
});

test('older JSON backup restore validates all rows, is additive, and handles over 1,000 entries', async () => {
  const db = await openStore({ vault, cache: memory() });
  await db.addTransaction(tx);
  const rows = Array.from({ length: 1201 }, (_, id) => ({ ...tx, id, user_id: 'private-user' }));
  const copy = (transactions) => db.importAllData(JSON.stringify({ version: 1, transactions }));
  await assert.rejects(copy([...rows, { ...tx, id: 3000, amount: -9 }]));
  assert.equal((await db.getCachedTransactions()).length, 1);
  assert.equal(await copy(rows), 1201);
  assert.equal(await copy(rows), 0);
  assert.equal((await db.getCachedTransactions()).length, 1202);
  assert.equal((await db.getCachedTransactions())[0].user_id, undefined);
  db.close();
});

test('two devices merge independent edits, deletions and offline changes', async () => {
  const api = transport();
  const a = await openStore({ vault, cache: memory(), api });
  const first = await a.addTransaction(tx);
  await a.getAllTransactions();
  const remote = await api.read((await api.list())[0].id);
  const b = await openStore({ vault, cache: memory(), api, remote });
  await a.addTransaction({ ...tx, amount: 50 });
  await b.addTransaction({ ...tx, amount: 75 });
  await a.getAllTransactions();
  assert.equal((await b.getAllTransactions()).length, 3);
  assert.equal((await a.getAllTransactions()).length, 3);
  await a.deleteTransaction(first.id);
  await a.getAllTransactions();
  await b.addTransaction(tx);
  assert.equal((await b.getAllTransactions()).some((r) => r.id === first.id), false);
  assert.equal((await a.getAllTransactions()).length, 3);
  assert.equal((await api.list()).length, 2);
  a.close();
  b.close();
});

test('concurrent edits converge in both directions', () => {
  const base = edit([], 'add', 'x', tx).records;
  const a = edit(base, 'update', 'x', { amount: 1 }).records;
  const b = edit(base, 'update', 'x', { amount: 2 }).records;
  assert.deepEqual(visible(merge(a,b)), visible(merge(b,a)));
});

test('failed uploads and conflicting sessions retain local changes', async () => {
  const api = transport();
  const cache = memory();
  const a = await openStore({ vault, cache, api, connect: async () => ({ user: { id: 'sub-B' }, api }) });
  const b = await openStore({ vault, cache, local: await cache.read() });
  await a.addTransaction(tx);
  await assert.rejects(b.addTransaction(tx), /stale/);
  api.write = async () => { throw new Error('storage full'); };
  assert.equal((await a.getAllTransactions()).length, 1);
  assert.match(a.status().error, /storage full/);
  assert.equal((await cache.read()).dirty, true);
  await assert.rejects(a.reconnect(), /Wrong Google account/);
  a.close();
  b.close();
});

test('an edit during upload stays pending until the subsequent upload', async () => {
  const api = transport();
  const a = await openStore({ vault, cache: memory(), api });
  const write = api.write;
  api.write = async (...args) => {
    await a.addTransaction(tx);
    return write(...args);
  };
  await a.getAllTransactions();
  assert(a.status().dirty);
  api.write = write;
  await a.getAllTransactions();
  assert(!a.status().dirty);
  assert.equal((await api.list()).length, 1);
  a.close();
});

test('a damaged Drive copy never overwrites the local copy or triggers an upload', async () => {
  const api = transport();
  const db = await openStore({ vault, cache: memory(), api });
  await db.addTransaction(tx);
  await api.write('bad', { header: vault.header, payload: {} });
  assert.equal((await db.getAllTransactions()).length, 1);
  assert.match(db.status().error, /verified/);
  assert.equal(db.status().dirty, true);
  assert.equal((await api.list()).length, 1);
  db.close();
});

test('Drive API uses private app folder, pagination, authenticated media upload and token expiry', async (t) => {
  const requests = [];
  const responses = [
    { files: [], nextPageToken: 'next' },
    { files: [{ name: 'spendwise-v1-one.json', id: 'file' }] },
    { id: 'file' }, { id: 'file' }, {},
  ];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return Response.json(responses.shift(), { status: requests.length === 5 ? 401 : 200 });
  });
  const api = driveClient({ access_token: 'demo-token', expires_in: 3600 });
  assert.equal((await api.list()).length, 1);
  assert.match(requests[0].url, /spaces=appDataFolder/);
  assert.match(requests[1].url, /pageToken=next/);
  const payload = await encrypt(vault, [tx]);
  await api.write('one', payload);
  assert.match(requests[2].options.body, /"parents":\["appDataFolder"\]/);
  assert(!requests[2].options.body.includes(tx.description));
  await api.write('one', payload, 'file');
  assert.equal(requests[3].options.method, 'PATCH');
  await assert.rejects(api.read('file'), /access denied/);
  assert(!api.valid());
  assert(requests.every(({ url, options }) => !url.includes('demo-token') && options.headers.Authorization === 'Bearer demo-token'));
});

test('previously imported entries survive Google-only sign-in, edits and backup restore', async () => {
  const { vault, driveKey } = await createGoogleVault('sub-A');
  const api = transport();
  const first = await openStore({ vault, cache: memory(), api });
  const backup = JSON.stringify({ version: 1, transactions: [{ ...tx, id: 27 }] });
  await first.importAllData(backup);
  await first.getAllTransactions();
  first.close();

  const remote = await api.read((await api.list())[0].id);
  const reopened = await fromDriveKey('sub-A', remote.header, driveKey);
  const next = await openStore({ vault: reopened, cache: memory(), api, remote });
  const [row] = await next.getCachedTransactions();
  assert.equal(row.id, 'legacy-27');
  assert.equal(row.amount, tx.amount);
  await next.updateTransaction(row.id, { amount: 200 });
  assert.equal(await next.importAllData(backup), 0);
  const rows = await next.getAllTransactions();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 200);
  next.close();
});

test('sharing SMS keeps financial details out of request query parameters', async () => {
  let listener;
  let result;
  const self = { location: { origin: 'https://local.example' }, addEventListener: (_, fn) => { listener = fn; } };
  const script = await readFile(new URL('../public/share-handler.js', import.meta.url), 'utf8');
  runInNewContext(script, { self, Response, URL, URLSearchParams });
  const text = 'Debited ₹100 to A & B #123';
  const request = new Request('https://local.example/share-entry', { method: 'POST', body: new URLSearchParams({ text }) });
  listener({ request, respondWith: (p) => { result = p; } });
  const response = await result;
  const url = new URL(response.headers.get('Location'));
  assert.equal(response.status, 303);
  assert.equal(url.search, '');
  assert.equal(new URLSearchParams(url.hash.slice('#share?'.length)).get('text'), text);
});

test('Google-only vault opens with its separate Drive key and preserves old vaults', async () => {
  const setup = await createGoogleVault('sub-A');
  const envelope = await encrypt(setup.vault, [tx]);
  assert.ok(!JSON.stringify(envelope).includes(setup.driveKey));
  const second = await fromDriveKey('sub-A', envelope.header, setup.driveKey);
  assert.deepEqual(await decrypt(structuredClone(second), envelope), [tx]);
  assert.equal(second.key.extractable, false);
  await assert.rejects(decrypt({ ...second, sub: 'sub-B' }, envelope));
  const old = await encrypt(vault, [tx]);
  const converted = await unlockVault('sub-A', vault.header, pass, true);
  assert.notEqual(converted.driveKey, pass);
  assert.deepEqual(await decrypt(await fromDriveKey('sub-A', old.header, converted.driveKey), old), [tx]);
});
