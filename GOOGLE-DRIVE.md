# SpendWise • Google Drive setup

SpendWise uses Google Identity Services for sign-in and syncs each person's entries to a private app folder in their own Drive. Use the same Google Cloud project across releases so existing accounts can still open their files.

## 1. Find your Google client

1. Open [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) using the Google account that manages your current Google login. Choose the project from the top bar.
2. Look for a **Web application** entry. Open it to see the **Client ID** ending in `.apps.googleusercontent.com`. Never copy the secret into Vite or this repository.
3. If you can't find a matching Web client, choose **Create client → Web application**.
4. Under **Authorized JavaScript origins**, add `https://spendwise-mint.vercel.app` to the existing production Web client, with no path or trailing slash. The Drive popup flow needs no additional redirect URI. Keep the previous origin only while you control it. Follow [Google’s production policy](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance) and keep local origins in a separate development project. On its development client, register `http://localhost` and `http://localhost:5173` or your actual dev port.

## 2. Configure Google Cloud

- Select the same project in [API Library → Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) and click **Enable**.
- In [Branding](https://console.cloud.google.com/auth/branding) set the app name, support and developer emails, authorized domain, homepage and privacy policy. Use a public, accurate policy for the deployed app. Explain what happens to Drive data, local storage, voice audio, SMS sharing and exported files. Complete verification if requested by Google.
- Under [Audience](https://console.cloud.google.com/auth/audience) use **External**. Personal projects only allow the creator and need a separate External project. Internal projects limit sign-in to an organization. During **Testing**, add the Google accounts you will test with under **Test users**.
- In [Data Access](https://console.cloud.google.com/auth/scopes), add the OpenID, email (`https://www.googleapis.com/auth/userinfo.email`) and `https://www.googleapis.com/auth/drive.appdata` scopes. If the Drive scope is missing, check the API is enabled in this project. SpendWise Drive requests access only to its app folder plus identity.
- After the tests below pass, go to **Audience → Publish app** and confirm **In production**. Test with a separate account outside the test list. Google Workspace administrators can still restrict access.

[Google client setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Audience and publishing](https://support.google.com/cloud/answer/15549945?hl=en) · [Drive app folder](https://developers.google.com/workspace/drive/api/guides/appdata)

## 3. Configure the web client

The live origin `https://spendwise-mint.vercel.app` and the previous origin `https://mycashbook-red.vercel.app` share a public Web client ID in `src/drive/clientId.js`. The privacy page is `https://spendwise-mint.vercel.app/privacy.html`. Other hosts require their own configuration. For local development add one line to your ignored `.env.local`, replacing the example with the development Web client ID.

```dotenv
VITE_GOOGLE_CLIENT_ID=1234567890-example.apps.googleusercontent.com
```

Restart `npm run dev`. For another production origin, set the matching Web client ID in the host's build environment and redeploy via HTTPS. The build-time variable overrides the registered origin's default. Google sign-in is disabled on unconfigured origins.

Before moving domains, sync pending edits on the old site and save a backup before enabling redirects. Each origin has separate browser storage. Sign in once at the new address with the same Google account to load synced entries. If the old site already redirects and edits are missing, keep its browser data intact and restore direct access to the old address to sync those edits.

## 4. Check your account and backups

1. Choose **Continue with Google**, select your account and grant access to SpendWise app data. Older encrypted vaults may need their original secret once to enable Google-only access.
2. Check **Drive synced**. Sign in with the same account on a second device to verify totals and historical reports.
3. Use **Settings → Back up data** to download an encrypted JSON file. **Restore backup** also accepts older SpendWise JSON files and skips entries with existing IDs. Keep older unencrypted files private.

## Daily use and boundaries

- The app encrypts transaction snapshots and backups with a random AES-256-GCM key and fresh 96-bit IVs. The data key is stored separately in the same private Drive app folder. Google can decrypt entries. Google-only access gives up end-to-end encryption. Converting an older vault uploads its random data key, never the original password or recovery code.
- The app downloads Google's identity script. As with any browser app, the code delivered by the website and dependencies must be trusted while unlocked. Google can observe account, file size and timing metadata. Normal PDF and Excel exports remain readable. Browser speech may use an external provider. Use on-device English voice when appropriate.
- The last signed-in account reopens automatically in the same browser. Its short-lived Drive token is encrypted under a separate non-exportable browser key and retains Google's original expiration. There is no refresh token. **Settings → Connect Google Drive** resumes sync for the same account when required. **Sign out** removes the stored keys, token and remembered account but keeps encrypted changes. Sign out on shared devices and never clear browser storage with pending changes.
- Sync checks occur on startup, after changes, on reconnect, when the app becomes visible and every two minutes while visible and authorized. Each installation updates its own encrypted snapshot. Deletions are retained to prevent stale devices restoring them. Concurrent edits to the same entry resolve by record version then random tie breaker. Keep a backup before editing the same entries offline on multiple devices. Snapshots grow with history. Keep one tab active to avoid stale writes.
- **Restore backup** adds missing entries and may bring back deleted ones. Encrypted JSON requires the matching Drive key or, for older backups, the original secret. Deleting the Drive key may permanently prevent recovery. Drive's hidden folder is not visible in My Drive. Removing Google Drive app data can remove synced copies.
- For `origin_mismatch`, check the exact protocol, host and port. For `access_denied`, check Audience, test users and granted scopes. For 403, check the Drive API, storage, permissions and Workspace restrictions. If a popup is blocked, allow popups for the site and retry. Use a regular browser if the installed PWA blocks Google popups.

[Google token lifecycle](https://developers.google.com/identity/oauth2/web/guides/use-token-model) · [OWASP key storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)

## Developer checks

Run `npm run test:drive`, `npm run test:voice`, `npm run lint` and `npm run build`. For an isolated local simulation, run `node scripts/preview-drive.mjs` and open the printed loopback URL with dummy data only. The mock Google service uses the test browser's local storage. This does not verify real OAuth consent, browser popup policy or Drive permissions.
