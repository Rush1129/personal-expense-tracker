import { createContext, useContext, useState, useEffect, useCallback } from 'react';

const AppContext = createContext(null);

export function AppProvider({ children, user, onSignOut, drive }) {
  const [transactions, setTransactions] = useState([]);
  const [driveStatus, setDriveStatus] = useState(() => drive.status());
  const [loading, setLoading] = useState(true);

  // Show the decrypted cache immediately. The Drive store notifies us after
  // local edits, file restores, and syncs, including failed sync attempts.
  useEffect(() => {
    let cancelled = false;
    const update = async () => {
      setDriveStatus(drive.status());
      const cached = await drive.getCachedTransactions();
      if (cancelled) return;
      setTransactions(cached);
      setLoading(false);
    };
    const retry = () => {
      if (!document.hidden && navigator.onLine && drive.status().connected) drive.getAllTransactions();
      else update();
    };
    const unsubscribe = drive.subscribe(update);
    update();
    if (drive.status().connected) drive.getAllTransactions();

    const interval = setInterval(retry, 120000);
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(interval);
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [drive]);

  const [darkMode, setDarkMode] = useState(() => {
    const stored = localStorage.getItem('spendwise-dark-mode');
    if (stored !== null) return JSON.parse(stored);
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  // engine: 'auto' (browser speech, on-device fallback) | 'on-device' (Whisper only)
  // smartCategories: use the on-device model when keyword rules can't pick a category
  // lang: speech recogniser language ('en-IN', 'hi-IN', …; see voice/languages)
  // englishDescriptions: save descriptions said in other languages in English
  const [voiceSettings, setVoiceSettings] = useState(() => {
    const defaults = { engine: 'auto', smartCategories: true, lang: 'en-IN', englishDescriptions: true };
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem('spendwise-voice') || '{}') };
    } catch {
      return defaults;
    }
  });

  useEffect(() => {
    localStorage.setItem('spendwise-voice', JSON.stringify(voiceSettings));
  }, [voiceSettings]);

  const updateVoiceSettings = useCallback((patch) => {
    setVoiceSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Dark mode effect
  useEffect(() => {
    localStorage.setItem('spendwise-dark-mode', JSON.stringify(darkMode));
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  // Pending changes remain in the encrypted cache if Drive is unreachable.
  const signOut = useCallback(async () => {
    const { dirty, connected } = drive.status();
    if (dirty && connected) await drive.getAllTransactions();
    await onSignOut();
  }, [drive, onSignOut]);

  const value = {
    transactions,
    drive,
    driveStatus,
    loading,
    darkMode,
    addTransaction: drive.addTransaction,
    updateTransaction: drive.updateTransaction,
    deleteTransaction: drive.deleteTransaction,
    restoreTransaction: drive.restoreTransaction,
    toggleDarkMode,
    user,
    signOut,
    voiceSettings,
    updateVoiceSettings,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within AppProvider');
  }
  return context;
}
