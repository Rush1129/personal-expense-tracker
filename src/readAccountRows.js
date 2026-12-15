// Keyset pagination is stable when other rows disappear. Supabase can limit
// responses below the requested page size, so read until an empty page.
export async function readAccountRows(client, userId, currentId) {
  if (!userId) throw new Error('Not signed in');
  const rows = [];
  let cursor;
  for (;;) {
    let query = client.from('transactions').select('*').eq('user_id', userId).order('id').limit(500);
    if (cursor !== undefined) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    if (currentId() !== userId || data.some((r) => r.user_id !== userId)) {
      throw new Error('Account mismatch. Sign in again.');
    }
    if (!data.length) return rows;
    const last = data.at(-1).id;
    if (!Number.isSafeInteger(last) || (cursor !== undefined && last <= cursor)) {
      throw new Error('Could not confirm the transaction page. Retry the copy.');
    }
    rows.push(...data);
    cursor = last;
  }
}
