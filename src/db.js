import Dexie from 'dexie';
import { readAccountRows } from './readAccountRows';
import { v4 as uuidv4 } from 'uuid';
import { supabase, isSupabaseConfigured, storedSession } from './supabaseClient';

// ==========================================
// IndexedDB (offline-first local storage)
// With cloud sync every account has its own cache on the device,
// opened by openAccountDb() after sign-in. Offline-only mode (no
// Supabase configured) has one cache and no accounts.
// ==========================================

const LEGACY_DB = 'SpendWiseDB';
const accountDbName = (userId) => `SpendWiseDB-${userId}`;

function openDb(name) {
  const store = new Dexie(name);
  store.version(1).stores({
    transactions: '++id, type, amount, description, category, date, createdAt, updatedAt',
  });
  return store;
}

let db = isSupabaseConfigured ? null : openDb(LEGACY_DB);

// Switches this device's cache to the signed-in account
export async function openAccountDb(userId) {
  await settle();
  if (db?.name === accountDbName(userId)) return;
  db?.close();
  db = openDb(accountDbName(userId));
  try {
    await adoptLegacyChanges();
  } catch (err) {
    console.warn('Could not move changes from before accounts:', err);
  }
}

// The version before accounts kept one cache per device. The first account to
// sign in takes over its changes that hadn't uploaded yet; everything that had
// uploaded comes back from the cloud.
async function adoptLegacyChanges() {
  if (!(await Dexie.exists(LEGACY_DB))) return;
  const legacy = openDb(LEGACY_DB);
  try {
    const pending = await legacy.transactions.filter((t) => !!t.pending).toArray();
    if (pending.length > 0) await db.transactions.bulkPut(pending);
  } finally {
    legacy.close();
  }
  await Dexie.delete(LEGACY_DB);
}

// Closes the account's cache after sign-out; `erase` also deletes it from the device
export async function closeAccountDb(userId, { erase = false } = {}) {
  await settle();
  if (db && (!userId || db.name === accountDbName(userId))) {
    db.close();
    db = null;
  }
  if (erase && userId) await Dexie.delete(accountDbName(userId));
}

// Waits for an upload or download that's running, so it doesn't land in another account's cache
function settle() {
  return Promise.allSettled([refreshing, syncing]);
}

// ==========================================
// Dual-mode CRUD: Supabase + IndexedDB
// When Supabase is configured, it acts as the
// source of truth, with IndexedDB as the cache.
// When not configured, IndexedDB is the only store.
//
// A change that can't reach Supabase stays in IndexedDB
// marked `pending: 'add' | 'update' | 'delete'` and is
// uploaded by syncPending(), so refreshing the cache from
// the cloud never wipes it. Entries added that way get a
// 'local-…' id until Supabase gives them a real one.
// ==========================================

const isLocalId = (id) => typeof id === 'string' && id.startsWith('local-');

const TOKEN_MARGIN_MS = 120_000;
const REFRESH_WAIT_MS = 4000;
const REFRESH_RETRY_MS = 30_000;
let refreshGaveUpAt = 0;

// Whether a cloud request can work now: online, with a live sign-in. Without
// one, row-level security shows an empty table and quietly ignores deletes, so
// changes wait as pending instead. An expired token gets one short refresh
// attempt; after that gives up, changes go straight to pending for a while
// (Supabase keeps retrying in the background and the app syncs once it works).
async function cloudReady() {
  if (!isSupabaseConfigured || !navigator.onLine) return false;
  const session = storedSession();
  if (!session) return false;
  if (session.expires_at * 1000 - Date.now() > TOKEN_MARGIN_MS) return true;
  if (Date.now() - refreshGaveUpAt < REFRESH_RETRY_MS) return false;
  const refreshed = await Promise.race([
    supabase.auth.getSession().then(({ data }) => !!data.session, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), REFRESH_WAIT_MS)),
  ]);
  if (!refreshed) refreshGaveUpAt = Date.now();
  return refreshed;
}

const notReadyError = () => new Error(navigator.onLine ? 'Not signed in' : 'Offline');

function withoutPending(row) {
  const copy = { ...row };
  delete copy.pending;
  return copy;
}

// A row to insert into Supabase, which assigns the id and the owner
// (user_id defaults to the signed-in account)
function cloudFields(row) {
  const fields = withoutPending(row);
  delete fields.id;
  delete fields.user_id;
  return fields;
}

// Cached rows for the UI: newest first, pending deletes hidden
function localTransactions() {
  return db.transactions
    .orderBy('date')
    .reverse()
    .filter((t) => t.pending !== 'delete')
    .toArray();
}

const pendingRows = () => db.transactions.filter((t) => !!t.pending);

// Ids changed on this device while a cloud download is in flight. That download
// may be older than the change, so the cache refresh keeps the local version.
let touchedDuringRefresh = null;
const touch = (...ids) => ids.forEach((id) => touchedDuringRefresh?.add(id));

async function pushPending(row) {
  if (row.pending === 'delete') {
    const { error } = await supabase.from('transactions').delete().eq('id', row.id);
    if (error) throw error;
    await db.transactions.delete(row.id);
    touch(row.id);
    return;
  }

  // An 'add' gets a new cloud id; an 'update' is written back under its own id
  // (re-created if it was deleted elsewhere, so the offline edit isn't lost)
  const query =
    row.pending === 'add'
      ? supabase.from('transactions').insert([cloudFields(row)])
      : supabase.from('transactions').upsert([withoutPending(row)]);
  const { data, error } = await query.select().single();
  if (error) throw error;

  await db.transaction('rw', db.transactions, async () => {
    await db.transactions.delete(row.id);
    await db.transactions.put(data);
  });
  touch(row.id, data.id);
}

let syncing = null;

// Why the latest upload or cloud download failed, or null if it didn't
let lastSyncError = null;
export const getSyncError = () => lastSyncError;

// Uploads pending changes and returns how many went up. Ones that still fail
// stay pending for the next try. Concurrent calls share one run, so nothing is
// uploaded twice.
export function syncPending() {
  if (!isSupabaseConfigured) return Promise.resolve(0);
  syncing ??= (async () => {
    lastSyncError = null;
    if (!(await cloudReady())) {
      lastSyncError = notReadyError().message;
      return 0;
    }
    let synced = 0;
    for (const row of await pendingRows().toArray()) {
      try {
        await pushPending(row);
        synced++;
      } catch (err) {
        lastSyncError = err.message;
        console.warn('Offline change not uploaded yet:', err.message);
      }
    }
    return synced;
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

export async function hasPendingChanges() {
  return (await pendingRows().count()) > 0;
}

export function countPendingChanges() {
  return pendingRows().count();
}

// What's saved on this device, without waiting for the network
export function getCachedTransactions() {
  return localTransactions();
}

let refreshing = null;

// Downloads from the cloud, uploads pending changes, then refreshes the cache.
// Concurrent calls share one run.
export function getAllTransactions() {
  if (!isSupabaseConfigured) return localTransactions();
  refreshing ??= refreshFromCloud().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

function allCloudRows(userId) {
  return readAccountRows(supabase, userId, () => storedSession()?.user.id);
}

// A read-only migration. Only the verified owner may copy a Supabase account.
// Keep this device's unsent changes, without uploading or deleting the originals.
export async function readOriginalEntries(email) {
  if (!supabase) throw new Error('Use a JSON backup from the original offline app.');
  const { data, error } = await supabase.auth.getUser();
  const user = data?.user;
  if (error || !user || !user.email || user.email.toLowerCase() !== email?.toLowerCase()) {
    throw new Error('Sign in to the original Supabase account with this email first, or import a JSON backup.');
  }
  const rows = await allCloudRows(user.id);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const name = accountDbName(user.id);
  if (await Dexie.exists(name)) {
    const source = openDb(name);
    try {
      for (const row of await source.transactions.toArray()) {
        if (!row.pending || (row.user_id && row.user_id !== user.id)) continue;
        if (row.pending === 'delete') byId.delete(row.id);
        else byId.set(row.id, withoutPending(row));
      }
    } finally {
      source.close();
    }
  }
  return [...byId.values()];
}

async function refreshFromCloud() {
  const touched = new Set();
  touchedDuringRefresh = touched;
  lastSyncError = null;
  try {
    if (!(await cloudReady())) throw notReadyError();
    const data = await allCloudRows(storedSession()?.user.id);

    // An empty cloud (a new Supabase project, say) gets everything saved on
    // this device. Checked before uploading pending changes: once those are up
    // the cloud isn't empty, and the refresh below would drop the rest.
    if (data.length === 0) return await seedEmptyCloud();

    // Rows these uploads change are marked touched, so the download above
    // (taken before them) doesn't overwrite them below
    await syncPending();

    // Refresh the IndexedDB cache, keeping changes that haven't uploaded yet
    // and rows changed on this device while the download was running
    await db.transaction('rw', db.transactions, async () => {
      const keep = await db.transactions.filter((t) => !!t.pending || touched.has(t.id)).toArray();
      const keepIds = new Set(keep.map((t) => t.id));
      const fresh = data.filter((t) => !keepIds.has(t.id) && !touched.has(t.id));
      await db.transactions.clear();
      await db.transactions.bulkPut([...fresh, ...keep]);
    });
    return localTransactions();
  } catch (err) {
    lastSyncError = err.message;
    console.warn('Supabase fetch failed, falling back to IndexedDB:', err.message);
    return localTransactions();
  } finally {
    touchedDuringRefresh = null;
  }
}

// The account has nothing in the cloud: uploads the entries added on this
// device that never reached the cloud, and caches the uploaded rows (with their
// cloud ids). Rows that came from the cloud are dropped, not uploaded: if this
// account can't see them they belong to someone else or were deleted. If the
// upload fails nothing changes here.
async function seedEmptyCloud() {
  const local = (await localTransactions()).filter((t) => t.pending === 'add');
  let uploaded = [];
  if (local.length > 0) {
    const { data, error } = await supabase.from('transactions').insert(local.map(cloudFields)).select();
    if (error) throw error;
    uploaded = data;
  }
  // Pending deletes go too: there's nothing left in the cloud to delete
  await db.transaction('rw', db.transactions, async () => {
    await db.transactions.clear();
    await db.transactions.bulkAdd(uploaded);
  });
  return localTransactions();
}


export async function addTransaction(data) {
  const now = new Date().toISOString();
  const transaction = {
    ...data,
    createdAt: now,
    updatedAt: now,
  };

  if (isSupabaseConfigured) {
    try {
      if (!(await cloudReady())) throw notReadyError();
      const { data: inserted, error } = await supabase
        .from('transactions')
        .insert([transaction])
        .select()
        .single();
      if (error) throw error;

      // Also cache locally
      await db.transactions.put({ ...inserted });
      touch(inserted.id);
      return inserted;
    } catch (err) {
      console.warn('Supabase insert failed, keeping it on this device to upload later:', err.message);
    }

    const pendingTx = { ...transaction, id: `local-${uuidv4()}`, pending: 'add' };
    await db.transactions.add(pendingTx);
    return pendingTx;
  }

  // Offline-only
  const id = await db.transactions.add(transaction);
  return { ...transaction, id };
}

export async function updateTransaction(id, data) {
  const now = new Date().toISOString();
  const updates = { ...data, updatedAt: now };

  if (isSupabaseConfigured && !isLocalId(id)) {
    try {
      if (!(await cloudReady())) throw notReadyError();
      const { data: updated, error } = await supabase
        .from('transactions')
        .update(updates)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;

      // Update local cache (replacing the row also clears a pending mark)
      await db.transactions.put({ ...updated });
      touch(id);
      return updated;
    } catch (err) {
      console.warn('Supabase update failed, keeping it on this device to upload later:', err.message);
    }
  }

  const existing = await db.transactions.get(id);
  if (!existing) throw new Error('Entry not found');
  // An entry that never reached the cloud is still an 'add'
  if (isSupabaseConfigured) updates.pending = existing.pending === 'add' ? 'add' : 'update';

  await db.transactions.update(id, updates);
  touch(id);
  return db.transactions.get(id);
}

export async function deleteTransaction(id) {
  const transaction = await db.transactions.get(id);

  if (isSupabaseConfigured && !isLocalId(id)) {
    try {
      if (!(await cloudReady())) throw notReadyError();
      const { error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', id);
      if (error) throw error;
    } catch (err) {
      console.warn('Supabase delete failed, deleting it from the cloud later:', err.message);
      await db.transactions.update(id, { pending: 'delete' });
      return transaction;
    }
  }

  await db.transactions.delete(id);
  touch(id);
  return transaction; // return deleted entry for undo
}

export async function restoreTransaction(transaction) {
  if (isSupabaseConfigured && !isLocalId(transaction.id)) {
    try {
      if (!(await cloudReady())) throw notReadyError();
      const row = withoutPending(transaction);
      // Upsert: if the delete never reached the cloud, the row is still there
      const { error } = await supabase
        .from('transactions')
        .upsert([row]);
      if (error) throw error;

      await db.transactions.put(row);
      touch(row.id);
      return;
    } catch (err) {
      console.warn('Supabase restore failed, restoring it in the cloud later:', err.message);
    }
  }

  if (isSupabaseConfigured) {
    await db.transactions.put({ ...transaction, pending: isLocalId(transaction.id) ? 'add' : 'update' });
  } else {
    await db.transactions.put(transaction);
  }
}

export async function getTransactionsByDateRange(startDate, endDate) {
  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .gte('date', startDate)
        .lte('date', endDate)
        .order('date', { ascending: false });
      if (error) throw error;
      return data;
    } catch (err) {
      console.warn('Supabase range query failed, falling back to IndexedDB:', err.message);
    }
  }

  return db.transactions
    .where('date')
    .between(startDate, endDate, true, true)
    .filter((t) => t.pending !== 'delete')
    .reverse()
    .sortBy('date');
}

export async function getTransactionsForMonth(year, month) {
  const start = new Date(year, month, 1).toISOString();
  const end = new Date(year, month + 1, 0, 23, 59, 59, 999).toISOString();
  return getTransactionsByDateRange(start, end);
}

// ==========================================
// Data Backup / Restore (JSON export/import)
// ==========================================

export async function exportAllData() {
  let transactions;
  if (isSupabaseConfigured) {
    try {
      // Without a live sign-in the cloud would look empty, so use this device's copy
      if (!(await cloudReady())) throw notReadyError();
      await syncPending();
      transactions = await readOriginalEntries(storedSession()?.user.email);
    } catch (err) {
      console.warn('Supabase export failed, exporting from IndexedDB:', err.message);
      transactions = (await localTransactions()).map(withoutPending);
    }
  } else {
    transactions = await db.transactions.toArray();
  }

  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    transactions,
  }, null, 2);
}

export async function importAllData(jsonString) {
  const data = JSON.parse(jsonString);
  if (!data.transactions || !Array.isArray(data.transactions)) {
    throw new Error('Invalid backup file format');
  }

  // Clear and re-import
  if (isSupabaseConfigured) {
    try {
      if (!(await cloudReady())) throw notReadyError();
      // Delete all of this account's entries in Supabase
      const { data: existing } = await supabase.from('transactions').select('id');
      if (existing?.length > 0) {
        const ids = existing.map(t => t.id);
        for (let i = 0; i < ids.length; i += 100) {
          const batch = ids.slice(i, i + 100);
          await supabase.from('transactions').delete().in('id', batch);
        }
      }

      // Insert in batches of 100
      for (let i = 0; i < data.transactions.length; i += 100) {
        const batch = data.transactions.slice(i, i + 100);
        // Remove local IDs that are auto-increment integers
        const cleaned = batch.map(cloudFields);
        await supabase.from('transactions').insert(cleaned);
      }
    } catch (err) {
      console.warn('Supabase import failed, importing to IndexedDB only:', err.message);
    }
  }

  // Always update IndexedDB
  await db.transactions.clear();
  await db.transactions.bulkAdd(data.transactions);
  return data.transactions.length;
}
