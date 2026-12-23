// Browser smoke test only. No OAuth or real Drive is used.
// Run with node scripts/preview-drive.mjs. This script is outside the app bundle.
import { createServer } from 'vite';

function fakeGoogle() {
  const fakeScope = 'https://www.googleapis.com/auth/drive.appdata';
  window.google = { accounts: { oauth2: {
    initTokenClient: ({ callback }) => ({
      requestAccessToken: () => callback({ access_token: 'mock', expires_in: 3600, scope: fakeScope }),
    }),
  } } };
  const original = window.fetch;
  window.fetch = async (url, opts) => {
    if (typeof url !== 'string' || opts?.headers?.Authorization !== 'Bearer mock') return original(url, opts);
    if (url.includes('/userinfo')) return Response.json({ sub: 'test-123', email: 'test@example.com', email_verified: true });
    const key = localStorage.getItem('mock-key');
    if (url.includes('/key?alt=media')) return Response.json(JSON.parse(key));
    if (url.includes('spendwise-key-')) return Response.json({ files: key ? [{ id: 'key' }] : [] });
    const data = JSON.parse(localStorage.getItem('mock-drive') || 'null');
    if (opts.method === 'POST' || opts.method === 'PATCH') {
      const item = opts.method === 'POST' ? { ...JSON.parse(opts.body.split('\r\n')[3]), id: 'test' } : data.item;
      item.version = String(Number(item.version || 0) + 1);
      const envelope = JSON.parse(opts.method === 'POST' ? opts.body.split('\r\n')[7] : opts.body);
      if (item.name.startsWith('spendwise-key-')) {
        localStorage.setItem('mock-key', JSON.stringify(envelope));
        return Response.json({ id: 'key' });
      }
      localStorage.setItem('mock-drive', JSON.stringify({ item, envelope }));
      return Response.json(item);
    }
    if (url.includes('alt=media')) return Response.json(data.envelope);
    return Response.json({ files: data ? [data.item] : [] });
  };
}

const server = await createServer({
  envDir: false,
  cacheDir: 'node_modules/.vite-drive-preview',
  optimizeDeps: { entries: ['src/main.jsx'], holdUntilCrawlEnd: false },
  define: { 'import.meta.env.VITE_GOOGLE_CLIENT_ID': JSON.stringify('mock-client') },
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  plugins: [{
    name: 'local-test-only',
    transformIndexHtml() {
      return [{ tag: 'script', children: `(${fakeGoogle.toString()})();`, injectTo: 'head-prepend' },
        { tag: 'div', children: 'Local test · simulated Google Drive · use dummy data only', attrs: {
          style: 'text-align:center;background:#cdf24a;color:black;padding:5px;font-size:13px;',
        }, injectTo: 'body-prepend' }];
    },
  }],
});
await server.listen();
server.printUrls();
