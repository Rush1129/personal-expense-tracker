import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LockKeyhole } from 'lucide-react';
import AuthGate, { GoogleMark } from './AuthGate';
import Logo from './Logo';
import GoogleConsent from './GoogleConsent';
import { authorize, loadGoogle } from '../drive/google';
import { openCache, readCache } from '../drive/cache';
import { createVault, unlockVault } from '../drive/crypto';
import { openStore } from '../drive/store';
import { isSupabaseConfigured } from '../supabaseClient';

// A Web client ID is public. Limit this deployment's default to its registered
// origin. Other hosts and development builds can supply their own Web client.
const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ||
  (window.location.origin === 'https://mycashbook-red.vercel.app'
    ? '980508166671-h2te64p50gsqara15oi1tt8v160770k7.apps.googleusercontent.com'
    : '');
const remembered = 'spendwise-drive-user';
const legacyMode = 'spendwise-original-mode';
const connect = (sub) => authorize(clientId, sub);

function previousUser() {
  try {
    return JSON.parse(localStorage.getItem(remembered)) || null;
  } catch {
    return null;
  }
}

export default function DriveGate({ children }) {
  const [legacy, setLegacy] = useState(() => clientId && !!sessionStorage.getItem(legacyMode));
  if (!clientId) return <AuthGate>{children}</AuthGate>;
  if (legacy) {
    // Keep the original OAuth redirect in its own mode for this tab.
    const back = () => {
      sessionStorage.removeItem(legacyMode);
      setLegacy(false);
    };
    return (
      <AuthGate onBack={back}>
        {(account) => children({ ...account, switchToDrive: back })}
      </AuthGate>
    );
  }
  return (
    <GoogleVault onLegacy={() => {
      sessionStorage.setItem(legacyMode, '1');
      setLegacy(true);
    }}>{children}</GoogleVault>
  );
}

const primary = 'w-full min-h-14 px-4 rounded-full bg-ink text-ink-inverse font-semibold flex items-center justify-center gap-3 disabled:opacity-50 press-effect';
const secondary = 'w-full min-h-12 px-4 rounded-full border border-line bg-surface font-semibold text-sm disabled:opacity-50 press-effect';
const input = 'w-full h-14 px-4 rounded-2xl border border-line bg-surface text-ink focus:border-ink';

function GoogleVault({ children, onLegacy }) {
  const [last, setLast] = useState(previousUser);
  const [session, setSession] = useState(null);
  const [account, setAccount] = useState(null);
  const [setup, setSetup] = useState(null);
  const [secret, setSecret] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const creating = session && !session.header;

  useEffect(() => {
    loadGoogle().catch(() => {});
  }, []);

  const reset = () => {
    setError('');
    setSession(null);
    setSetup(null);
    setSecret('');
    setRepeat('');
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
    setSession({ user, api, local, remote, header: local?.envelope.header ?? remote?.header });
  }

  async function enter(vault) {
    const { user } = session;
    const cache = openCache(user.id);
    let drive;
    try {
      if (creating && (await session.api.list()).length) {
        throw new Error('A vault was just created on another device. Go back and sign in again.');
      }
      drive = await openStore({ ...session, vault, cache, connect });
      localStorage.setItem(remembered, JSON.stringify(user));
    } catch (err) {
      cache.close();
      throw err;
    }
    const signOut = () => {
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
    run(async () => {
      if (creating) {
        if (secret !== repeat) throw new Error('The passphrases do not match.');
        setSetup(await createVault(session.user.id, secret));
        setSecret('');
        setRepeat('');
      } else {
        await enter(await unlockVault(session.user.id, session.header, secret));
      }
    });
  }

  if (account) return children(account);
  return (
    <div className="min-h-dvh flex items-center bg-bg text-ink px-5 safe-top">
      <main className="mx-auto w-full max-w-sm flex flex-col gap-4 py-12 slide-up">
        <Logo size={64} />
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">
            {!session ? 'Welcome to SpendWise' : setup ? 'Save your recovery code' :
              creating ? 'Protect your expenses' : 'Unlock your expenses'}
          </h1>
          <p className="mt-2 text-muted text-[15px] break-words">
            {session ? session.user.email : 'Track your money offline and sync encrypted entries to your own Google Drive.'}
          </p>
        </div>
        {!session ? (
          <>
            <GoogleConsent className="mt-2 h-14 rounded-full bg-surface border border-line text-base font-semibold flex items-center justify-center gap-3 press-effect disabled:opacity-50"
              disabled={busy} onContinue={() => run(() => start(false))}>
              <GoogleMark />{busy ? 'Opening…' : 'Continue with Google'}
            </GoogleConsent>
            {last && (
              <button className={secondary} disabled={busy} onClick={() => run(() => start(true))}>
                Unlock offline · {last.email}
              </button>
            )}
            <p className="text-sm text-muted leading-relaxed">
              Record spending and income, review monthly reports and export your entries. SpendWise can only access its own folder in Drive.
            </p>
            <button className={primary} disabled={busy} onClick={onLegacy}>
              {isSupabaseConfigured ? 'Open original Supabase login' : 'Open original offline data'}
            </button>
          </>
        ) : setup ? (
          <>
            <p className="text-sm">Store this code separately in a safe place. It can unlock your data if you forget your passphrase. It will only be shown once.</p>
            <code className="select-all break-all rounded-2xl bg-surface border border-line p-4">{setup.recovery}</code>
            <button className={primary} disabled={busy} onClick={() => run(() => enter(setup.vault))}>
              {busy ? 'Opening…' : 'I saved my code · Continue'}
            </button>
          </>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              {creating ? 'Choose a separate strong passphrase of at least 12 characters. You will need it or your recovery code on every device. Never enter your Google password here.'
                : 'Enter your SpendWise passphrase or recovery code. Your key stays on this device.'}
            </p>
            <label className="text-sm font-semibold" htmlFor="vault-pass">SpendWise passphrase{!creating && ' or recovery code'}</label>
            <input className={input} id="vault-pass" type="password" autoComplete={creating ? 'new-password' : 'current-password'}
              value={secret} required onChange={(e) => setSecret(e.target.value)} />
            {creating && (
              <input className={input} type="password" autoComplete="new-password" placeholder="Confirm passphrase"
                aria-label="Confirm passphrase" value={repeat} required onChange={(e) => setRepeat(e.target.value)} />
            )}
            <button className={primary} disabled={busy}>
              <LockKeyhole size={18} />{busy ? 'Please wait…' : creating ? 'Create encrypted vault' : 'Unlock'}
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
