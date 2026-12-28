import { decrypt, encrypt, fromDriveKey, unlockVault } from './crypto.js';
import { edit, merge, visible, importRows } from './records.js';
import { resumeDrive } from './google.js';

// Restore only an existing device session. Never create a vault, overwrite
// pending changes or write a remembered key during startup.
export async function resumeStore({ sub, clientId, cache, connect }) {
  const local = await cache.read();
  const header = local?.envelope?.header;
  if (!header?.id) return null;
  const device = await cache.device(header);
  if (!device?.key) return null;
  const api = await resumeDrive(clientId, sub, device.access);
  if (!api && device.access) {
    await cache.updateAccess(header.id, null, device.access.expiresAt).catch(() => {});
  }
  return openStore({ vault: { sub, header, key: device.key }, cache, local, api, connect });
}

// Cache and transport are injected so offline sync can be tested without Google.
export async function openStore({ vault, cache, local, remote, api, connect }) {
  let records = merge(local ? await decrypt(vault, local.envelope) : [], remote ? await decrypt(vault, remote) : []);
  let copy = local;
  let error = '';
  let closed = false;
  let writing = Promise.resolve();
  let syncing;
  let timer;
  const listeners = new Set();
  const seen = new Map();
  const notify = () => { if (!closed) listeners.forEach((fn) => fn()); };
  function ensureOpen() {
    if (closed) throw new Error('This vault is locked.');
  }
  function serialize(operation) {
    const work = writing.then(() => {
      ensureOpen();
      return operation();
    });
    writing = work.catch(() => {});
    return work;
  }

  async function persist(next, dirty, fileId = copy?.fileId, envelope) {
    const nextCopy = {
      device: copy?.device ?? crypto.randomUUID(), fileId, dirty,
      revision: crypto.randomUUID(), envelope: envelope ?? await encrypt(vault, next),
    };
    ensureOpen();
    await cache.commit(copy, nextCopy);
    records = next;
    copy = nextCopy;
    notify();
  }
  if (!local) await persist(records, !remote);

  function schedule() {
    clearTimeout(timer);
    if (api?.valid() && !closed) timer = setTimeout(() => sync(), 850);
  }

  function mutate(fn) {
    return serialize(async () => {
      const next = fn(records);
      await persist(next.records, true);
      schedule();
      return next.result;
    });
  }

  async function exchange() {
    ensureOpen();
    if (!api?.valid()) throw new Error('Reconnect Google Drive to sync.');
    const files = await api.list();
    const incoming = [];
    for (const file of files) {
      if (file.version && seen.get(file.id) === file.version) continue;
      const envelope = await api.read(file.id);
      incoming.push(await decrypt(vault, envelope));
    }
    await serialize(async () => {
      if (incoming.length) {
        const next = merge(records, ...incoming);
        // merge keeps the order of existing IDs. Reopening another tab with
        // the same versions shouldn't invalidate the first tab's local copy.
        const changed = next.length !== records.length ||
          next.some((r, i) => r.clock !== records[i].clock || r.stamp !== records[i].stamp);
        if (changed) await persist(next, copy.dirty);
      }
      for (const file of files) seen.set(file.id, file.version);
    });

    const snapshot = copy;
    const own = files.find((f) => f.id === snapshot.fileId && f.name === `spendwise-v1-${snapshot.device}.json`);
    if (!snapshot.dirty && files.length && (!snapshot.fileId || own)) return;
    // Do not start a stale upload if a second tab committed a newer local edit.
    if ((await cache.read())?.revision !== snapshot.revision) throw new Error('Reload to use the latest local copy.');
    ensureOpen();
    const result = await api.write(snapshot.device, snapshot.envelope, own?.id);
    if (!result?.id) throw new Error('Drive did not confirm this upload.');
    await serialize(async () => {
      // An edit made during upload must remain pending for the next pass.
      const stillDirty = copy.revision !== snapshot.revision;
      await persist(records, stillDirty, result.id, copy.envelope);
      seen.set(result.id, result.version);
      if (stillDirty) schedule();
    });
  }

  function sync() {
    if (syncing) return syncing;
    const locks = globalThis.navigator?.locks;
    const run = () => locks ? locks.request('SpendWise-' + vault.sub, exchange) : exchange();
    syncing = Promise.resolve().then(run).then(() => { error = ''; }).catch((err) => {
      error = err.message || 'Could not sync Google Drive.';
      if (api?.expiresAt && !api.valid()) {
        return cache.updateAccess(vault.header.id, null, api.expiresAt).catch(() => {});
      }
    }).finally(() => {
      syncing = null;
      notify();
    });
    notify();
    return syncing;
  }

  const getCachedTransactions = async () => visible(records);
  return {
    getCachedTransactions,
    async getAllTransactions() {
      await sync();
      return visible(records);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    status: () => ({ dirty: copy.dirty, connected: !!api?.valid(), syncing: !!syncing, error }),
    async reconnect() {
      const auth = await connect(vault.sub);
      if (auth.user.id !== vault.sub) throw new Error('Wrong Google account.');
      ensureOpen();
      if (auth.access) await cache.updateAccess(vault.header.id, auth.access);
      ensureOpen();
      api = auth.api;
      await sync();
    },
    addTransaction: (data) => mutate((r) => edit(r, 'add', crypto.randomUUID(), data)),
    updateTransaction: (id, data) => mutate((r) => edit(r, 'update', id, data)),
    deleteTransaction: (id) => mutate((r) => edit(r, 'delete', id)),
    restoreTransaction: (row) => mutate((r) => edit(r, 'restore', row.id, row)),
    async exportAllData() {
      await writing;
      ensureOpen();
      return JSON.stringify(copy.envelope);
    },
    async importAllData(text, secret) {
      const data = JSON.parse(text);
      if (data.header) {
        let source = vault;
        if (data.header.id !== vault.header.id) {
          if (data.header.google) {
            const key = await api?.readKey(data.header.id);
            if (!key) throw new Error('Restore requires the original Drive key. Connect the matching Google account.');
            source = await fromDriveKey(vault.sub, data.header, key);
          } else {
            source = await unlockVault(vault.sub, data.header, secret ?? '');
          }
        }
        const rows = visible(merge(await decrypt(source, data)));
        return mutate((r) => importRows(r, rows));
      }
      if (data.version !== 1) throw new Error('Choose a SpendWise JSON backup.');
      return mutate((r) => importRows(r, data.transactions, true));
    },
    vaultId: vault.header.id,
    close() {
      closed = true;
      clearTimeout(timer);
      listeners.clear();
      api = null;
      cache.close();
    },
  };
}
