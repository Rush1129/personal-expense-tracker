# SpendWise • Google Drive setup

Set aside the original Supabase account until the copy has been checked. Drive mode uses Google Identity Services directly. Each person authorizes their own Drive, then unlocks a separate encrypted vault. No public Supabase signup, SQL change, Google secret or backend is required.

## 1. Find your Google client

1. Open [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) using the Google account that manages your current Google login. Choose the project from the top bar.
2. Look for a **Web application** entry. Open it to see the **Client ID** ending in `.apps.googleusercontent.com`. For a clue about the right project, compare the ID with **Supabase → Authentication → Sign In / Providers → Google → Client IDs**. Never copy the secret into Vite or this repository.
3. If you can't find a matching Web client, choose **Create client → Web application**. You can leave the existing Supabase client untouched. Keep the same Google Cloud project for future versions of Drive storage. Google scopes the private folder to the app.
4. Under **Authorized JavaScript origins**, add the exact hosted origin, with no path or trailing slash. The production client for this deployment uses `https://mycashbook-red.vercel.app`. Retain the original Supabase callback. The Drive popup flow needs no additional redirect URI. Follow [Google’s production policy](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance) and keep local origins in a separate development project. On its development client, register `http://localhost` and `http://localhost:5173` or your actual dev port.

## 2. Configure Google Cloud

- Select the same project in [API Library → Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) and click **Enable**.
- In [Branding](https://console.cloud.google.com/auth/branding) set the app name, support and developer emails, authorized domain, homepage and privacy policy. Use a public, accurate policy for the deployed app. Explain what happens to existing Supabase data, local storage, voice audio, SMS sharing and exported files. Complete verification if requested by Google.
- Under [Audience](https://console.cloud.google.com/auth/audience) use **External**. Personal projects only allow the creator and need a separate External project. Internal projects limit sign-in to an organization. During **Testing**, add the Google accounts you will test with under **Test users**.
- In [Data Access](https://console.cloud.google.com/auth/scopes), add the OpenID, email (`https://www.googleapis.com/auth/userinfo.email`) and `https://www.googleapis.com/auth/drive.appdata` scopes. If the Drive scope is missing, check the API is enabled in this project. Keep existing scopes that your original Supabase client needs. SpendWise Drive requests access only to its app folder plus identity.
- After the tests below pass, go to **Audience → Publish app** and confirm **In production**. Test with a separate account outside the test list. Google Workspace administrators can still restrict access.

[Google client setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Audience and publishing](https://support.google.com/cloud/answer/15549945?hl=en) · [Drive app folder](https://developers.google.com/workspace/drive/api/guides/appdata)

## 3. Enable the feature

The live origin `https://mycashbook-red.vercel.app` uses its registered public Web client ID in `DriveGate.jsx`. The privacy page is `/privacy.html`. Other hosts require their own configuration. For local development add one line to your ignored `.env.local`, replacing the example with the development Web client ID.

```dotenv
VITE_GOOGLE_CLIENT_ID=1234567890-example.apps.googleusercontent.com
```

Keep the existing Supabase URL and anon key for migration. Restart `npm run dev`. For another production origin, set the matching Web client ID in the host's build environment and redeploy via HTTPS. The build-time variable overrides the registered origin's default. Other origins without a client ID keep the original login or local-only behavior. To roll back the live deployment, restore a prior build. Drive changes never automatically copy to Supabase.

## 4. Copy existing data once

1. Sync your original account on each old device first. Avoid editing the original account during migration. In **Settings → Back up data**, save a safety copy in a private location. Original JSON files are plaintext. Check the number of transactions and a few older reports.
2. With Drive enabled, choose **Open original Supabase login** and sign in. Then select **Settings → Switch to encrypted Google Drive** on that same browser. This leaves the original session active so it can be read during migration.
3. Choose **Continue with Google**, use the same email and grant app-data access. Set up the vault on **one device first**. Choose a long, unique SpendWise passphrase and store the recovery code separately in a password manager. Either secret can unlock the vault. Losing both means the data cannot be recovered. A Google password reset will not unlock it.
4. In **Settings → Copy original Supabase entries**, check the email and count before confirming. It reads your rows in pages and includes pending changes on this browser. The original data stays intact. For offline-only data or a different email, use **Settings → Restore backup** and select the original JSON instead. Existing IDs are skipped. The copy is a one-time migration, not continuous synchronization between services.
5. Check **Drive synced**, download an encrypted JSON backup and compare totals, transaction count and historical reports on a second device signed in to the same Google account. Try unlocking with the recovery code. Check an unrelated Google account has its own empty vault.
6. Sign out of the original account separately, especially on shared devices. Keep originals until the copy is verified. Their original privacy rules still apply. Drive encryption cannot retroactively protect existing Supabase rows, old caches, old downloads or backups. No original data is deleted by the migration.

## Daily use and boundaries

- The app encrypts transaction snapshots and backups with a random AES-256-GCM key and fresh 96-bit IVs. A passphrase and an independent random recovery code each wrap that key using PBKDF2-HMAC-SHA-256 with 600,000 iterations and a random vault salt. The Google subject binds the key to the account. The app never sends those secrets to Drive. Only encrypted snapshots, wrapped keys and format metadata go into Drive. The browser stores the last account email and ID for offline unlock, plus sync metadata and encrypted entries. Protect the unlocked browser and device.
- The app downloads Google's identity script. As with any browser app, the code delivered by the website and dependencies must be trusted while unlocked. Google can observe account, file size and timing metadata. Normal PDF and Excel exports remain readable. Browser speech may use an external provider. Use on-device English voice when appropriate.
- Sign-in tokens stay in memory. Google access expires. **Settings → Connect Google Drive** requests access again for the same account. Offline unlock requires an existing local copy and the passphrase or recovery code. **Lock and sign out** keeps encrypted changes on the device but removes the offline shortcut. Never clear browser storage with pending changes.
- Sync checks occur on startup, after changes, on reconnect, when the app becomes visible and every two minutes while visible and authorized. Each installation updates its own encrypted snapshot. Deletions are retained to prevent stale devices restoring them. Concurrent edits to the same entry resolve by record version then random tie breaker. Keep a backup before editing the same entries offline on multiple devices. Snapshots grow with history. Keep one tab active to avoid stale writes.
- **Restore backup** in Drive mode adds missing entries and may bring back deleted ones. To recover after loss of the app folder, create a replacement vault with the same Google account and import an encrypted backup with its original passphrase or recovery code. Drive's hidden folder is not visible in My Drive. Removing Google Drive app data can remove synced copies.
- For `origin_mismatch`, check the exact protocol, host and port. For `access_denied`, check Audience, test users and granted scopes. For 403, check the Drive API, storage, permissions and Workspace restrictions. If a popup is blocked, allow popups for the site and retry. Use a regular browser if the installed PWA blocks Google popups.

[Google token lifecycle](https://developers.google.com/identity/oauth2/web/guides/use-token-model) · [OWASP key storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)

## Developer checks

Run `npm run test:drive`, `npm run test:voice`, `npm run lint` and `npm run build`. For an isolated local simulation, run `node scripts/preview-drive.mjs` and open the printed loopback URL with dummy data only. The mock Google service uses the test tab's session storage. This does not verify real OAuth consent, browser popup policy or Drive permissions.
