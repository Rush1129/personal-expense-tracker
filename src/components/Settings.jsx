import { useState, useRef } from 'react';
import { useApp } from '../AppContext';
import { browserSpeechSupported } from '../voice/useVoiceInput';
import { LEVEL_NOTES, VOICE_LANGUAGES, getVoiceLanguage } from '../voice/languages';
import {
  Moon, Sun, Download, Upload, Shield, ChevronRight, ChevronDown, Database, Smartphone, RefreshCw,
  Mic, Sparkles, LogOut, UserRound, Languages,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Segmented, Switch } from './Controls';
import GoogleConsent from './GoogleConsent';

export default function Settings() {
  const {
    darkMode, toggleDarkMode, transactions, voiceSettings, updateVoiceSettings,
    user, signOut, drive, driveStatus,
  } = useApp();
  const fileInputRef = useRef(null);
  const [importing, setImporting] = useState(false);
  const [oldBackup, setOldBackup] = useState(null);
  const [backupSecret, setBackupSecret] = useState('');
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const voiceLang = getVoiceLanguage(voiceSettings.lang);
  const indianLanguage = voiceLang.id !== 'en';

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch (err) {
      toast.error(`Couldn't sign out: ${err.message}`);
    } finally {
      setSigningOut(false);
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

  const handleExportData = async () => {
    try {
      const data = await drive.exportAllData();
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
      const backup = JSON.parse(text);
      if (backup.header && !backup.header.google && backup.header.id !== drive.vaultId) {
        setOldBackup(text);
        return;
      }
      if (!window.confirm('Add missing entries from this backup? Existing entries will be kept. Deleted entries in the backup may be restored.')) return;
      const added = await drive.importAllData(text);
      toast.success(`Added ${added} entries`);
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
      <Group title="Account">
        <div className={row}>
          <RowIcon icon={UserRound} />
          <RowText title={user.email} sub="Signed in with Google" />
        </div>
        <Divider />
        <button onClick={handleSignOut} disabled={signingOut} className={rowButton}>
          <RowIcon icon={LogOut} />
          <RowText title="Sign out" sub="Stops automatic sign-in on this device. Pending changes stay encrypted." />
          <Chevron />
        </button>
      </Group>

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

      <Group title="Encrypted storage">
        <div className={row}>
          <RowIcon icon={Shield} tone="income" />
          <RowText title="Google Drive" sub={driveStatus.error ||
            (driveStatus.dirty ? 'Encrypted on this device. Upload pending.' :
              driveStatus.connected ? 'Encrypted entries and key stored in Drive' : 'Your entries are available on this device. Connect to resume sync.')} />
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
      </Group>

      {/* Data management */}
      <Group title="Data">
        <div className={row}>
          <RowIcon icon={Database} />
          <RowText title="Total entries" sub="In this vault" />
          <span className="shrink-0 text-[17px] font-semibold tabular-nums">{transactions.length}</span>
        </div>
        <Divider />
        <button onClick={handleExportData} className={rowButton}>
          <RowIcon icon={Download} />
          <RowText title="Back up data" sub="Encrypted JSON requires your matching Drive key" />
          <Chevron />
        </button>
        <Divider />
        <button onClick={() => fileInputRef.current?.click()} disabled={importing} className={rowButton}>
          <RowIcon icon={Upload} />
          <RowText title={importing ? 'Importing...' : 'Restore backup'} sub="Add missing entries from encrypted or original JSON" />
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
            sub="Google Drive stores both the encrypted entries and their key. Anyone using this browser can open offline data until sign-out. Browser speech may send audio to a speech service. On-device voice stays local."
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
