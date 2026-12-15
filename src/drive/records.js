// Each change advances the record's logical clock. A random tie breaker gives
// every device the same result for concurrent edits, even with skewed clocks.
// Deletions are retained so a long-offline phone can't resurrect a deleted row.
function clean(row, id) {
  const { type, description, amount, category, date, createdAt, updatedAt } = row;
  if (!['income', 'expense'].includes(type) || !Number.isFinite(Number(amount)) || Number(amount) <= 0 ||
      typeof date !== 'string' || !Number.isFinite(Date.parse(date)) ||
      typeof (description ?? '') !== 'string' || typeof (category ?? 'other') !== 'string') {
    throw new Error('Invalid transaction. Nothing was imported.');
  }
  return {
    id, type, amount: Number(amount), description: description ?? '', category: category || 'other',
    date, createdAt: createdAt || date, updatedAt: updatedAt || createdAt || date,
  };
}

export function merge(...copies) {
  const latest = new Map();
  for (const records of copies) {
    if (!Array.isArray(records)) throw new Error('Invalid vault contents.');
    for (const change of records) {
      const { id, clock, stamp, value } = change;
      if (!id || typeof id !== 'string' || !Number.isSafeInteger(clock) || clock < 1 ||
          !stamp || typeof stamp !== 'string') throw new Error('Invalid vault record.');
      const prev = latest.get(id);
      if (!prev || clock > prev.clock || (clock === prev.clock && stamp > prev.stamp)) {
        latest.set(id, { id, clock, stamp, value: value === null ? null : clean(value, id) });
      }
    }
  }
  return [...latest.values()];
}

export const visible = (records) => records.filter((r) => r.value !== null)
  .map((r) => r.value).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

function change(id, value, prev) {
  return { id, clock: (prev?.clock ?? 0) + 1, stamp: crypto.randomUUID(), value };
}

export function edit(records, action, id, input) {
  const prev = records.find((r) => r.id === id);
  if ((action === 'update' || action === 'delete') && !prev?.value) throw new Error('Entry no longer exists.');
  const now = new Date().toISOString();
  const value = action === 'delete' ? null : clean({
    createdAt: now, ...prev?.value, ...input, updatedAt: now,
  }, id);
  return { records: merge(records, [change(id, value, prev)]), result: value ?? prev.value };
}

// Imports are additive. Never delete the current vault or overwrite newer edits
// just because an older backup was selected. Treat legacy IDs as a separate space.
export function importRows(records, rows, legacy = false) {
  if (!Array.isArray(rows)) throw new Error('Invalid backup file.');
  const existing = new Map(records.map((r) => [r.id, r]));
  const added = [];
  for (const row of rows) {
    if (!row || (!Number.isSafeInteger(row.id) && !(typeof row.id === 'string' && row.id))) {
      throw new Error('Backup contains a missing or invalid transaction ID.');
    }
    const id = legacy ? 'legacy-' + row.id : String(row.id);
    const value = clean(row, id);
    if (existing.get(id)?.value) continue;
    const entry = change(id, value, existing.get(id));
    existing.set(id, entry);
    added.push(entry);
  }
  return { records: merge(records, added), result: added.length };
}
