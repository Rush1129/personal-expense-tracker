const scope = 'https://www.googleapis.com/auth/drive.appdata';
const filesUrl = 'https://www.googleapis.com/drive/v3/files';
const uploadUrl = 'https://www.googleapis.com/upload/drive/v3/files';
const prefix = 'spendwise-v1-';

let loading;
export function loadGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = resolve;
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load Google. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

// Request new grants only on a click. Reconnecting must use the same account.
export async function authorize(clientId, expectedSub) {
  if (!clientId) throw new Error('Google sign-in is unavailable on this site.');
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth) {
    await loadGoogle();
    throw new Error('Google is ready. Tap again to connect.');
  }
  const token = await new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: 'openid email ' + scope,
      include_granted_scopes: false,
      prompt: expectedSub ? '' : 'select_account',
      login_hint: expectedSub,
      callback: (r) => {
        if (!r.access_token || !r.scope?.split(' ').includes(scope)) {
          reject(new Error('Grant access to SpendWise app data in Google Drive to sync.'));
        } else resolve(r);
      },
      error_callback: () => reject(new Error('Google sign-in closed. Allow pop-ups and try again.')),
    });
    client.requestAccessToken();
  });
  const expiresAt = expiry(token);
  const api = driveClient(token, expiresAt);
  const profile = await api.request('https://openidconnect.googleapis.com/v1/userinfo');
  if (!profile.sub || !profile.email || !profile.email_verified) throw new Error('Google could not verify your email.');
  if (expectedSub && expectedSub !== profile.sub) throw new Error('Choose the same Google account to reconnect.');
  const user = { id: profile.sub, email: profile.email };
  const access = await protectAccess(clientId, user.id, token.access_token, expiresAt);
  return { api, user, access };
}

const expiry = (token) => Date.now() + Number(token.expires_in) * 1000 - 30000;
const utf8 = new TextEncoder();
const binding = (clientId, sub, expiresAt) => utf8.encode(JSON.stringify([clientId, sub, expiresAt]));

// Device-only, separate from the vault key that syncs to Drive. Never put a
// bearer token in localStorage, a transaction snapshot or an exported backup.
export async function protectAccess(clientId, sub, token, expiresAt) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: binding(clientId, sub, expiresAt) }, key, utf8.encode(token)
  );
  return { key, iv, ciphertext, expiresAt };
}

export async function resumeDrive(clientId, sub, access) {
  if (!clientId || !access || !Number.isFinite(access.expiresAt) || access.expiresAt <= Date.now()) return null;
  const { key, iv, ciphertext, expiresAt } = access;
  try {
    const bytes = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: binding(clientId, sub, expiresAt) }, key, ciphertext
    );
    return driveClient({ access_token: new TextDecoder().decode(bytes) }, expiresAt);
  } catch {
    // Losing the short-lived authorization must not lock a working local vault.
    return null;
  }
}

export function driveClient(token, expires = expiry(token)) {
  const expiresAt = expires;
  const valid = () => Date.now() < expires;
  async function request(url, options = {}) {
    if (!valid()) throw new Error('Reconnect Google Drive to sync.');
    const response = await fetch(url, {
      ...options, cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { ...options.headers, Authorization: 'Bearer ' + token.access_token },
      signal: AbortSignal.timeout(45000),
    });
    if (response.status === 401 || response.status === 403) {
      expires = 0;
      throw new Error('Drive access denied. Check permissions, storage and the Drive API, then reconnect.');
    }
    if (!response.ok) throw new Error(`Google Drive request failed (${response.status}). Try syncing again.`);
    return response.json();
  }

  async function list() {
    const found = [];
    let pageToken;
    do {
      const query = new URLSearchParams({
        spaces: 'appDataFolder', q: `trashed = false and name contains '${prefix}'`,
        fields: 'nextPageToken,incompleteSearch,files(id,name,version)', pageSize: '100',
      });
      if (pageToken) query.set('pageToken', pageToken);
      const page = await request(`${filesUrl}?${query}`);
      if (page.incompleteSearch || !Array.isArray(page.files)) throw new Error('Incomplete Drive listing. Retry sync.');
      found.push(...page.files.filter((f) => f.name.startsWith(prefix) && f.name.endsWith('.json')));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return found;
  }

  const read = (id) => request(`${filesUrl}/${encodeURIComponent(id)}?alt=media`);

  // Each installation writes only its own snapshot. Concurrent devices never
  // replace each other's files. Their authenticated records merge on download.
  async function write(device, envelope, previousId, filename = prefix + device + '.json') {
    const content = JSON.stringify(envelope);
    if (previousId) {
      return request(`${uploadUrl}/${encodeURIComponent(previousId)}?uploadType=media&fields=id,version`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: content,
      });
    }
    const boundary = 'spendwise_' + crypto.randomUUID();
    const metadata = { name: filename, parents: ['appDataFolder'] };
    const body = [
      '--' + boundary, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(metadata),
      '--' + boundary, 'Content-Type: application/json', '', content, '--' + boundary + '--', '',
    ].join('\r\n');
    return request(uploadUrl + '?uploadType=multipart&fields=id,version', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
    });
  }

  function keyName(id) {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid SpendWise vault ID.');
    return 'spendwise-key-' + id + '.json';
  }

  async function readKey(id) {
    const query = new URLSearchParams({
      spaces: 'appDataFolder', q: "trashed = false and name = '" + keyName(id) + "'",
      fields: 'incompleteSearch,files(id)',
    });
    const page = await request(filesUrl + '?' + query);
    if (page.incompleteSearch || !Array.isArray(page.files)) throw new Error('Retry Google sign-in.');
    if (!page.files.length) return null;
    const data = await read(page.files[0].id);
    if (data.id !== id || !data.key) throw new Error('Invalid SpendWise key file.');
    return data.key;
  }

  async function saveKey(id, key) {
    const result = await write(null, { id, key }, null, keyName(id));
    if (!result?.id) throw new Error('Drive could not save the account key.');
  }

  return { request, valid, list, read, write, readKey, saveKey, expiresAt };
}
