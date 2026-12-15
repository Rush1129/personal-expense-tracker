// The user's Google account identifies a vault. Only a passphrase or a separate
// offline recovery code can unwrap its random data key. Neither is persisted.
const utf8 = new TextEncoder();
const decode = new TextDecoder();
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const dataKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

async function wrappingKey(secret, salt) {
  const material = await crypto.subtle.importKey('raw', utf8.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: bytes(salt) },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

async function seal(key, plain, context) {
  const iv = random(12);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8.encode(context) }, key, plain
  );
  return { iv: base64(iv), ciphertext: base64(new Uint8Array(encrypted)) };
}

function open(key, box, context) {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes(box.iv), additionalData: utf8.encode(context) },
    key, bytes(box.ciphertext)
  );
}

const context = (sub, id, kind) => JSON.stringify(['SpendWise', 1, sub, id, kind]);

export async function createVault(sub, passphrase) {
  if (/^SW1-[\w-]{43}$/.test(passphrase)) throw new Error('Choose a passphrase different from a recovery code.');
  if (passphrase.trim().length < 12) throw new Error('Use at least 12 characters for the passphrase.');
  const raw = random(32);
  const recovery = 'SW1-' + base64(random(32)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const header = { version: 1, id: crypto.randomUUID(), salt: base64(random(16)) };
  try {
    for (const [kind, secret] of [['password', passphrase], ['recovery', recovery]]) {
      header[kind] = await seal(await wrappingKey(secret, header.salt), raw, context(sub, header.id, kind));
    }
    return { vault: { sub, header, key: await dataKey(raw) }, recovery };
  } finally {
    raw.fill(0);
  }
}

export async function unlockVault(sub, header, secret) {
  if (header?.version !== 1 || !header.id || !header.salt) throw new Error('Unsupported encrypted vault.');
  const kind = /^SW1-[\w-]{43}$/.test(secret) ? 'recovery' : 'password';
  try {
    const key = await wrappingKey(secret, header.salt);
    const raw = new Uint8Array(await open(key, header[kind], context(sub, header.id, kind)));
    try {
      return { sub, header, key: await dataKey(raw) };
    } finally {
      raw.fill(0);
    }
  } catch {
    throw new Error('Could not unlock. Check your Google account, passphrase or recovery code.');
  }
}

export async function encrypt(vault, value) {
  const { sub, key, header } = vault;
  const payload = await seal(key, utf8.encode(JSON.stringify(value)), context(sub, header.id, JSON.stringify(header)));
  return { header, payload };
}

export async function decrypt(vault, envelope) {
  const { sub, key, header } = vault;
  if (header.id !== envelope?.header?.id || envelope.header.version !== 1) {
    throw new Error('This is a different vault. No data was overwritten.');
  }
  try {
    const plain = await open(key, envelope.payload, context(sub, header.id, JSON.stringify(envelope.header)));
    return JSON.parse(decode.decode(plain));
  } catch {
    throw new Error('An encrypted copy could not be verified. No data was overwritten.');
  }
}
