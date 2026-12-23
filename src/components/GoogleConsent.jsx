import { useRef } from 'react';

export default function GoogleConsent({ onContinue, className, disabled, children }) {
  const dialog = useRef(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => dialog.current.showModal()}>
        {children}
      </button>
      <dialog ref={dialog} aria-labelledby="drive-consent-title"
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-surface text-ink p-6 backdrop:bg-black/50">
        <h2 id="drive-consent-title" className="text-xl font-bold">Connect your Google Drive</h2>
        <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted">
          <p>SpendWise uses your Google account ID and email to identify your vault. Anyone using this browser can open your offline entries until you sign out.</p>
          <p>SpendWise reads and writes encrypted expense files in its own Google Drive app folder to sync across devices. An encrypted copy stays on this device. Your other Drive files are outside this permission.</p>
          <p>Drive also stores your encryption key for Google-only sign-in. Google can decrypt your entries. SpendWise does not sell your Google data or use it for ads. Read the <a className="underline text-ink" href="/privacy.html" target="_blank" rel="noopener noreferrer">privacy policy</a>.</p>
        </div>
        <button type="button" className="mt-5 w-full rounded-full min-h-12 bg-ink text-ink-inverse font-semibold"
          onClick={() => {
            dialog.current.close();
            onContinue();
          }}>
          Agree and continue to Google
        </button>
        <button type="button" className="mt-2 w-full min-h-11 font-semibold" onClick={() => dialog.current.close()}>
          Cancel
        </button>
      </dialog>
    </>
  );
}
