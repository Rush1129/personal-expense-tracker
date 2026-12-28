import Dexie from 'dexie';

export function openCache(sub) {
  const db = new Dexie('SpendWiseDrive-' + sub);
  db.version(1).stores({ vault: 'slot' });
  const read = () => db.vault.get('current');
  return {
    read,
    async device(header) {
      const entry = await db.vault.get('device-key');
      return entry?.id === header.id ? entry : null;
    },
    forgetKey: () => db.vault.delete('device-key'),
    rememberKey: ({ header, key }, access) => db.vault.put({ slot: 'device-key', id: header.id, key, access }),
    // Update an existing session only. A late reconnect must never undo a sign-out.
    async updateAccess(id, access, previousExpiry) {
      await db.transaction('rw', db.vault, async () => {
        const entry = await db.vault.get('device-key');
        if (entry?.id !== id || (previousExpiry && previousExpiry !== entry.access?.expiresAt)) return;
        await db.vault.update('device-key', { access });
      });
    },
    async commit(previous, next) {
      // Encryption happens outside the IDB transaction. Reject stale writes from
      // another tab instead of silently replacing its offline changes.
      await db.transaction('rw', db.vault, async () => {
        const current = await read();
        if (current?.revision !== previous?.revision) {
          throw new Error('Another tab updated SpendWise. Reload to unlock the latest copy.');
        }
        await db.vault.put({ ...next, slot: 'current' });
      });
    },
    close: () => db.close(),
  };
}

export async function readCache(sub) {
  const db = openCache(sub);
  try {
    return await db.read();
  } finally {
    db.close();
  }
}
