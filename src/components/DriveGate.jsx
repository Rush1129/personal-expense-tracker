import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LockKeyhole } from 'lucide-react';
import Logo from './Logo';
import GoogleConsent from './GoogleConsent';
import { authorize, loadGoogle } from '../drive/google';
import { openCache, readCache } from '../drive/cache';
import { createGoogleVault, fromDriveKey, unlockVault } from '../drive/crypto';
import { openStore } from '../drive/store';

// A Web client ID is public. Limit this deployment's default to its registered
// origin. Other hosts and development builds can supply their own Web client.
const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ||
  (window.location.origin === 'https://mycashbook-red.vercel.app'
    ? '980508166671-h2te64p50gsqara15oi1tt8v160770k7.apps.googleusercontent.com'
    : '');
const remembered = 'spendwise-drive-user';
const connect = (sub) => authorize(clientId, sub);

function previousUser() {
  try {
    return JSON.parse(localStorage.getItem(remembered)) || null;
  } catch {
    return null;
  }
}

const primary = 'w-full min-h-14 px-4 rounded-full bg-ink text-ink-inverse font-semibold flex items-center justify-center gap-3 disabled:opacity-50 press-effect';
const secondary = 'w-full min-h-12 px-4 rounded-full border border-line bg-surface font-semibold text-sm disabled:opacity-50 press-effect';
const input = 'w-full h-14 px-4 rounded-2xl border border-line bg-surface text-ink focus:border-ink';

export default function DriveGate({ children }) {
  const [last, setLast] = useState(previousUser);
  const [session, setSession] = useState(null);
  const [account, setAccount] = useState(null);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (clientId) loadGoogle().catch(() => {});
  }, []);

  const reset = () => {
    setError('');
    setSession(null);
    setSecret('');
  };

  async function run(fn) {
    setBusy(true);
    setError('');
    try {
      if (!window.isSecureContext || !crypto.subtle) throw new Error('Use HTTPS or localhost for encrypted storage.');
      await fn();
    } catch (err) {
      setError(err.message || 'Could not open SpendWise. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function start(offline) {
    const { user, api } = offline ? { user: last } : await connect();
    const local = await readCache(user.id);
    if (!api && !local) throw new Error('No local vault found. Connect Google Drive first.');
    let remote;
    if (!local) {
      const files = await api.list();
      if (files.length) {
        remote = await api.read(files[0].id);
        if (!remote?.header?.id || !remote.payload) throw new Error('Drive contains an unreadable vault. Setup stopped.');
      }
    }
    const header = local?.envelope.header ?? remote?.header;
    const current = { user, api, local, remote, header };
    if (!header) return enter(current, await createGoogleVault(user.id));
    if (offline) {
      const cache = openCache(user.id);
      try {
        const key = await cache.deviceKey(header);
        if (!key) throw new Error('Sign in with Google once to enable offline access.');
        return enter(current, { vault: { sub: user.id, header, key } });
      } finally {
        cache.close();
      }
    }
    const key = await api.readKey(header.id);
    if (key) return enter(current, { vault: await fromDriveKey(user.id, header, key) });
    if (header.google) throw new Error('Your Drive key is missing. Keep any signed-in device and its local data intact.');
    setSession(current);
  }

  async function enter(session, { vault, driveKey }) {
    const { user } = session;
    const cache = openCache(user.id);
    let drive;
    try {
      if (!session.header && (await session.api.list()).length) {
        throw new Error('A vault was just created on another device. Go back and sign in again.');
      }
      if (!session.header) await session.api.saveKey(vault.header.id, driveKey);
      drive = await openStore({ ...session, vault, cache, connect });
      // Only convert after authenticating the old snapshot with its original key.
      if (session.header && driveKey) await session.api.saveKey(vault.header.id, driveKey);
      await cache.rememberKey(vault);
      localStorage.setItem(remembered, JSON.stringify(user));
    } catch (err) {
      drive?.close();
      cache.close();
      throw err;
    }
    const signOut = async () => {
      await cache.forgetKey();
      drive.close();
      toast.remove();
      localStorage.removeItem(remembered);
      setLast(null);
      setAccount(null);
      reset();
    };
    reset();
    setAccount({ user, drive, signOut });
  }

  function submit(e) {
    e.preventDefault();
    run(async () => enter(session, await unlockVault(session.user.id, session.header, secret, true)));
  }

  if (account) return children(account);
  return (
    <div className="min-h-dvh flex items-center bg-bg text-ink px-5 safe-top">
      <main className="mx-auto w-full max-w-sm flex flex-col gap-4 py-12 slide-up">
        <Logo size={64} />
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">
            {!session ? 'Welcome to SpendWise' : 'Connect your existing vault'}
          </h1>
          <p className="mt-2 text-muted text-[15px] break-words">
            {session ? session.user.email : 'Track your money offline and sync encrypted entries to your own Google Drive.'}
          </p>
        </div>
        {!session ? (
          <>
            <GoogleConsent className="mt-2 h-14 rounded-full bg-surface border border-line text-base font-semibold flex items-center justify-center gap-3 press-effect disabled:opacity-50"
              disabled={busy || !clientId} onContinue={() => run(() => start(false))}>
              <GoogleMark />{busy ? 'Opening…' : 'Continue with Google'}
            </GoogleConsent>
            {!clientId && (
              <p role="alert" className="text-sm text-muted">Google sign-in is unavailable on this site. Configure VITE_GOOGLE_CLIENT_ID for this address.</p>
            )}
            {last && (
              <button className={secondary} disabled={busy} onClick={() => run(() => start(true))}>
                Open offline · {last.email}
              </button>
            )}
            <p className="text-sm text-muted leading-relaxed">
              Record spending and income, review monthly reports and export your entries. SpendWise can only access its own folder in Drive.
            </p>
          </>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              This older vault needs its original passphrase or recovery code once. Continuing saves the encryption key in Drive so Google can decrypt your entries. Your original secret stays here.
            </p>
            <label className="text-sm font-semibold" htmlFor="vault-pass">Original vault secret</label>
            <input className={input} id="vault-pass" type="password" autoComplete="current-password"
              value={secret} required onChange={(e) => setSecret(e.target.value)} />
            <button className={primary} disabled={busy}>
              <LockKeyhole size={18} />{busy ? 'Please wait…' : 'Enable Google-only access'}
            </button>
          </form>
        )}
        {error && <p role="alert" className="text-danger text-sm">{error}</p>}
        {session && <button className="text-sm font-semibold underline" disabled={busy} onClick={reset}>Back to sign-in</button>}
        <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="self-center text-sm text-muted underline underline-offset-4">Privacy policy</a>
      </main>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="w-5 h-5" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
