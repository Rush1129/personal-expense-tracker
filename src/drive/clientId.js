// Use the same public Web client for both production addresses so users keep
// access to the same Google Drive app folder. Never match arbitrary previews.
const productionOrigins = new Set([
  'https://spendwise-mint.vercel.app',
  'https://mycashbook-red.vercel.app',
]);
const productionClient = '980508166671-h2te64p50gsqara15oi1tt8v160770k7.apps.googleusercontent.com';

export function resolveClientId(origin, configuredId) {
  return configuredId?.trim() || (productionOrigins.has(origin) ? productionClient : '');
}
