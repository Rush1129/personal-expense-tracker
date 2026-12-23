import { useState, useRef } from 'react';
import { useApp } from '../AppContext';
import { exportAllData, importAllData, readOriginalEntries } from '../db';
import { isSupabaseConfigured, checkSupabaseHealth, storedSession } from '../supabaseClient';
import { browserSpeechSupported } from '../voice/useVoiceInput';
import { LEVEL_NOTES, VOICE_LANGUAGES, getVoiceLanguage } from '../voice/languages';
import {
  Moon, Sun, Download, Upload, Shield, ChevronRight, ChevronDown, Database, Smartphone, Cloud, RefreshCw,
  CheckCircle2, Mic, Sparkles, CloudCheck, LogOut, UserRound, Languages,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Segmented, Switch } from './Controls';
import GoogleConsent from './GoogleConsent';

export default function Settings() {
  const {
    darkMode, toggleDarkMode, refreshTransactions, syncNow, transactions, voiceSettings, updateVoiceSettings,
    user, signOut, drive, driveStatus, switchToDrive,
  } = useApp();
  const fileInputRef = useRef(null);
  const [importing, setImporting] = useState(false);
  const [oldBackup, setOldBackup] = useState(null);
  const [backupSecret, setBackupSecret] = useState('');
  const [testingSupabase, setTestingSupabase] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // Changes that would be lost by signing out now; a second tap signs out anyway
  const [unsent, setUnsent] = useState(0);
  const voiceLang = getVoiceLanguage(voiceSettings.lang);
  const indianLanguage = voiceLang.id !== 'en';

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      setUnsent(await signOut({ force: unsent > 0 }));
    } catch (err) {
      toast.error(`Couldn't sign out: ${err.message}`);
    } finally {
      setSigningOut(false);
    }
  };

  const handleTestSupabase = async () => {
    setTestingSupabase(true);
    try {
      const res = await checkSupabaseHealth();
      if (res.ok) {
        toast.success('Connected to Supabase successfully!');
      } else {
        toast.error(`Supabase Error: ${res.error}`);
      }
    } catch (err) {
      toast.error(`Connection failed: ${err.message}`);
    } finally {
      setTestingSupabase(false);
    }
  };

  // Uploads only what hasn't reached the cloud yet, so entries aren't duplicated
  const handleSyncToSupabase = async () => {
    setSyncingCloud(true);
    try {
      const problem = await syncNow();
      if (problem) toast.error(problem, { id: 'sync', duration: 5000 });
      else toast.success('All entries synced', { id: 'sync' });
    } finally {
      setSyncingCloud(false);
    }
  };


  const handleDriveSync = async () => {
    setSyncingCloud(true);
    try {
      if (drive.status().connected) await drive.getAllTransactions();
      else await drive.reconnect();
      const status = drive.status();
      if (status.error) throw new Error(status.error);
      toast.success(status.dirty ? 'Saved locally. Upload pending.' : 'Drive synced');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSyncingCloud(false);
    }
  };

  const copyOriginal = async () => {
    setImporting(true);
    try {
      const rows = await readOriginalEntries(user.email);
      if (!rows.length) return toast('No original entries found.');
      if (!window.confirm(`Copy ${rows.length} entries for ${user.email} into this encrypted vault? Existing IDs will be skipped. The originals stay in Supabase.`)) return;
      const count = await drive.importAllData(JSON.stringify({ version: 1, transactions: rows }));
      toast.success(`Copied ${count} entries. Check Drive sync before switching devices.`);
    } catch (err) {
      toast.error(err.message, { duration: 6000 });
    } finally {
      setImporting(false);
    }
  };

  const handleExportData = async () => {
    try {
      const data = drive ? await drive.exportAllData() : await exportAllData();
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `SpendWise_Backup_${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Backup exported successfully!');
    } catch (err) {
      toast.error('Failed to export data');
      console.error(err);
    }
  };

  const handleImportData = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImporting(true);
    try {
      const text = await file.text();
      if (drive) {
        const backup = JSON.parse(text);
        if (backup.header && !backup.header.google && backup.header.id !== drive.vaultId) {
          setOldBackup(text);
          return;
        }
        if (!window.confirm('Add missing entries from this backup? Existing entries will be kept. Deleted entries in the backup may be restored.')) return;
        const added = await drive.importAllData(text);
        toast.success(`Added ${added} entries`);
        return;
      }
      if (!window.confirm('Replace the original account’s entries with this backup?')) return;
      const count = await importAllData(text);
      await refreshTransactions();
      toast.success(`Restored ${count} transactions!`);
    } catch (err) {
      toast.error('Failed to import: ' + err.message);
      console.error(err);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };


  return (
    <div className="flex flex-col gap-5">
      {/* App info */}
      <div className="bg-hero text-hero-ink rounded-3xl p-4 flex items-center gap-3.5">
        <span className="w-14 h-14 shrink-0 rounded-[18px] bg-accent text-on-accent dark:bg-on-accent dark:text-accent flex items-center justify-center text-[26px] font-bold">
          ₹
        </span>
        <div className="flex-1 min-w-0">
          <h2 className="text-[17px] font-semibold">SpendWise</h2>
          <p className="text-[13px] text-hero-muted">Personal expense tracker · Offline-first</p>
        </div>
        <span className="shrink-0 text-[11px] font-semibold rounded-full px-2 py-1 border border-current/25">v1.0.0</span>
      </div>

      {/* Account */}
      {user && (
        <Group title="Account">
          <div className={row}>
            <RowIcon icon={UserRound} />
            <RowText
              title={user.email}
              sub={user.app_metadata?.provider === 'google' ? 'Signed in with Google' : 'Signed in with email'}
            />
          </div>
          <Divider />
          <button onClick={handleSignOut} disabled={signingOut} className={rowButton}>
            <RowIcon icon={LogOut} />
            <RowText
              title={drive ? 'Lock and sign out' : unsent > 0 ? 'Sign out anyway' : 'Sign out'}
              sub={
                drive ? 'Removes offline access. Sign in with Google to reopen pending changes.' :
                signingOut
                  ? 'Uploading your entries first…'
                  : unsent > 0
                    ? `${unsent} ${unsent === 1 ? "change hasn't" : "changes haven't"} uploaded yet and will be lost. Tap again to sign out anyway.`
                    : 'Your entries stay in the cloud and are removed from this device'
              }
            />
            <Chevron />
          </button>
        </Group>
      )}

      {/* Appearance */}
      <Group title="Appearance">
        <button
          onClick={toggleDarkMode}
          role="switch"
          aria-checked={darkMode}
          className={rowButton}
        >
          <RowIcon icon={darkMode ? Moon : Sun} />
          <RowText title="Dark mode" sub={darkMode ? 'On' : 'Off'} />
          <Switch on={darkMode} />
        </button>
      </Group>

      {/* Voice input */}
      <Group title="Voice input">
        {/* A native select over the row, so phones show their own picker */}
        <label className={`${rowButton} relative cursor-pointer`}>
          <RowIcon icon={Languages} />
          <RowText
            title="Language"
            sub={`${voiceLang.native === voiceLang.name ? voiceLang.name : `${voiceLang.name} (${voiceLang.native})`}. ${
              LEVEL_NOTES[voiceLang.level]
            }.${indianLanguage ? " Uses your browser's speech service, so it needs internet." : ''}`}
          />
          <span className="shrink-0 inline-flex items-center gap-1 text-sm font-semibold">
            {voiceLang.native}
            <ChevronDown className="w-4 h-4 text-muted" strokeWidth={2.2} />
          </span>
          <select
            aria-label="Voice language"
            value={voiceLang.code}
            onChange={(e) => updateVoiceSettings({ lang: e.target.value })}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          >
            {VOICE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.native === l.name ? l.name : `${l.native} · ${l.name}`}
              </option>
            ))}
          </select>
        </label>
        <Divider />
        <div className="p-3.5 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <RowIcon icon={Mic} />
            <RowText
              title="Speech recognition"
              sub={
                voiceSettings.engine === 'on-device'
                  ? indianLanguage
                    ? `The on-device model only understands English, so ${voiceLang.name} voice needs Auto. You can still type in ${voiceLang.name}.`
                    : 'Private: audio stays on this device. One-time ~41 MB model download.'
                  : !browserSpeechSupported
                    ? indianLanguage
                      ? `Your browser has no built-in speech service, so ${voiceLang.name} voice isn't available here. You can still type in ${voiceLang.name}.`
                      : 'Your browser has no built-in speech service, so the on-device model is used.'
                    : indianLanguage
                      ? "Using your browser's speech service. The on-device model is English-only, so there's no offline fallback."
                      : "Fast, using your browser's speech service. Falls back to on-device if it fails."
              }
            />
          </div>
          <Segmented
            tone="ink"
            size="sm"
            value={voiceSettings.engine}
            onChange={(engine) => updateVoiceSettings({ engine })}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'on-device', label: 'On-device only' },
            ]}
          />
        </div>
        <Divider />
        <button
          onClick={() => updateVoiceSettings({ englishDescriptions: !voiceSettings.englishDescriptions })}
          role="switch"
          aria-checked={voiceSettings.englishDescriptions}
          className={rowButton}
        >
          <RowIcon icon={Languages} />
          <RowText
            title="Save descriptions in English"
            sub={
              voiceSettings.englishDescriptions
                ? 'Common words are translated and the rest written in English letters, e.g. "दोस्तों के साथ डिनर" becomes "Dinner with friends"'
                : 'Descriptions are saved the way you said them'
            }
          />
          <Switch on={voiceSettings.englishDescriptions} />
        </button>
        <Divider />
        <button
          onClick={() => updateVoiceSettings({ smartCategories: !voiceSettings.smartCategories })}
          role="switch"
          aria-checked={voiceSettings.smartCategories}
          className={rowButton}
        >
          <RowIcon icon={Sparkles} />
          <RowText
            title="AI category detection"
            sub={`On-device model picks a category when keywords don't match (~23 MB, one-time)${
              indianLanguage && !voiceSettings.englishDescriptions
                ? `. English descriptions only; ${voiceLang.name} uses keywords`
                : ''
            }`}
          />
          <Switch on={voiceSettings.smartCategories} />
        </button>
      </Group>

      {drive ? (
        <Group title="Encrypted storage">
          <div className={row}>
            <RowIcon icon={Shield} tone="income" />
            <RowText title="Google Drive" sub={driveStatus.error ||
              (driveStatus.dirty ? 'Encrypted on this device. Upload pending.' :
                driveStatus.connected ? 'Encrypted entries and key stored in Drive' : 'Offline copy unlocked. Connect to check for changes.')} />
          </div>
          <Divider />
          {driveStatus.connected ? (
            <button onClick={handleDriveSync} disabled={syncingCloud || driveStatus.syncing} className={rowButton}>
              <RowIcon icon={RefreshCw} spin={syncingCloud || driveStatus.syncing} />
              <RowText title="Sync now" sub="Send local changes and check your other devices" />
              <Chevron />
            </button>
          ) : (
            <GoogleConsent onContinue={handleDriveSync} disabled={syncingCloud || driveStatus.syncing} className={rowButton}>
              <RowIcon icon={RefreshCw} spin={syncingCloud} />
              <RowText title="Connect Google Drive" sub="Send local changes and check your other devices" />
              <Chevron />
            </GoogleConsent>
          )}
          {isSupabaseConfigured && (
            <>
              <Divider />
              <button onClick={copyOriginal} disabled={importing || driveStatus.syncing} className={rowButton}>
                <RowIcon icon={Database} />
                <RowText title="Copy original Supabase entries" sub={storedSession() ?
                  'One-time copy from the same email. Your Supabase entries stay there.' :
                  'Sign in through the original login first, or restore a JSON backup below.'} />
                <Chevron />
              </button>
            </>
          )}
        </Group>
      ) : (
      <>
      <Group title="Cloud database">
        <div className={row}>
          <RowIcon icon={isSupabaseConfigured ? CloudCheck : Cloud} tone={isSupabaseConfigured ? 'income' : undefined} />
          <RowText
            title={isSupabaseConfigured ? 'Supabase cloud sync' : 'Local storage only'}
            sub={
              isSupabaseConfigured
                ? 'Your entries sync with your account in the cloud'
                : 'Configure VITE_SUPABASE_URL in .env to enable cloud sync'
            }
          />
          {isSupabaseConfigured ? (
            <span className="shrink-0 inline-flex items-center gap-1.5 text-xs font-semibold text-income">
              <span className="w-2 h-2 rounded-full bg-income animate-pulse" />
              Live
            </span>
          ) : (
            <span className="shrink-0 text-xs font-semibold text-muted">Offline only</span>
          )}
        </div>

        {isSupabaseConfigured && (
          <>
            <Divider />
            <button onClick={handleTestSupabase} disabled={testingSupabase} className={rowButton}>
              <RowIcon icon={CheckCircle2} spin={testingSupabase} />
              <RowText
                title="Test connection"
                sub={testingSupabase ? 'Checking Supabase connection...' : 'Verify Supabase credentials and database table'}
              />
              <Chevron />
            </button>
            <Divider />
            <button onClick={handleSyncToSupabase} disabled={syncingCloud} className={rowButton}>
              <RowIcon icon={RefreshCw} spin={syncingCloud} />
              <RowText
                title="Upload unsynced entries"
                sub={syncingCloud ? 'Uploading...' : 'Send entries saved only on this device to the cloud'}
              />
              <Chevron />
            </button>
          </>
        )}
      </Group>

      {switchToDrive && (
        <button onClick={() => { toast.remove(); switchToDrive(); }} className="card p-4 text-left rounded-[22px]">
          <RowText title="Switch to encrypted Google Drive" sub={user ?
            'Continue with the same Google email, then choose Copy original Supabase entries. Sign out here separately.' :
            'Back up your original data first, then restore the JSON file in Drive mode.'} />
        </button>
      )}
      </>
      )}

      {/* Data management */}
      <Group title="Data">
        <div className={row}>
          <RowIcon icon={Database} />
          <RowText title="Total entries" sub={drive ? 'In this vault' : isSupabaseConfigured ? 'Cloud synced' : 'Stored locally'} />
          <span className="shrink-0 text-[17px] font-semibold tabular-nums">{transactions.length}</span>
        </div>
        <Divider />
        <button onClick={handleExportData} className={rowButton}>
          <RowIcon icon={Download} />
          <RowText title="Back up data" sub={drive ? 'Encrypted JSON requires your matching Drive key' : 'Export all data as a JSON file'} />
          <Chevron />
        </button>
        <Divider />
        <button onClick={() => fileInputRef.current?.click()} disabled={importing} className={rowButton}>
          <RowIcon icon={Upload} />
          <RowText title={importing ? 'Importing...' : 'Restore backup'} sub={drive ? 'Add missing entries from encrypted or original JSON' : 'Import from a JSON backup file'} />
          <Chevron />
        </button>
        {oldBackup && (
          <form className="p-4 flex flex-col gap-3" onSubmit={async (event) => {
            event.preventDefault();
            setImporting(true);
            try {
              const added = await drive.importAllData(oldBackup, backupSecret);
              toast.success(`Added ${added} entries`);
              setOldBackup(null);
            } catch (err) {
              toast.error(err.message);
            } finally {
              setBackupSecret('');
              setImporting(false);
            }
          }}>
            <label className="text-sm" htmlFor="old-vault">Enter the old passphrase or recovery code for this account to add missing entries.</label>
            <input className="rounded-xl border border-line bg-bg p-3" id="old-vault" type="password" required
              value={backupSecret} onChange={(e) => setBackupSecret(e.target.value)} />
            <button disabled={importing} className="font-semibold">Unlock and import</button>
            <button type="button" onClick={() => { setBackupSecret(''); setOldBackup(null); }}>Cancel</button>
          </form>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          onChange={handleImportData}
          className="hidden"
        />
      </Group>

      {/* About */}
      <Group title="About">
        <div className={row}>
          <RowIcon icon={Smartphone} />
          <RowText title="Install as app" sub='Use "Add to Home Screen" in your browser menu for the best experience' />
        </div>
        <Divider />
        <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className={rowButton}>
          <RowIcon icon={Shield} />
          <RowText
            title="Privacy policy"
            sub={`${
              drive ? 'Google Drive stores both the encrypted entries and their key. Anyone using this browser can open offline data until sign-out.' :
              isSupabaseConfigured ? 'Supabase administrators can read the original entries.' : 'Entries are stored on this device.'
            } Browser speech may send audio to a speech service. On-device voice stays local.`}
          />
          <Chevron />
        </a>
      </Group>
    </div>
  );
}

const row = 'flex items-center gap-3 p-3.5';
const rowButton = `w-full text-left ${row} hover:bg-sunken/60 transition-colors disabled:opacity-60 disabled:cursor-wait`;

function Group({ title, children }) {
  return (
    <section>
      <h2 className="mx-1 mb-2.5 text-xs font-semibold uppercase tracking-[0.06em] text-muted">{title}</h2>
      <div className="card rounded-[22px] overflow-hidden">{children}</div>
    </section>
  );
}

function RowIcon({ icon: Icon, tone, spin }) {
  return (
    <span
      className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${
        tone === 'income' ? 'bg-income-soft text-income' : 'bg-sunken'
      }`}
    >
      <Icon className={`w-5 h-5 ${spin ? 'animate-spin' : ''}`} />
    </span>
  );
}

function RowText({ title, sub }) {
  return (
    <span className="flex-1 min-w-0 flex flex-col gap-0.5">
      <span className="text-[15px] font-medium">{title}</span>
      {sub && <span className="text-[13px] leading-snug text-muted">{sub}</span>}
    </span>
  );
}

function Divider() {
  return <div className="h-px bg-divider ml-[66px]" />;
}

function Chevron() {
  return <ChevronRight className="w-[18px] h-[18px] shrink-0 text-muted" strokeWidth={2.2} />;
}
