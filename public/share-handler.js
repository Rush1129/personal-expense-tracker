// Handle Android shares in the installed PWA, before a network request. A
// fragment carries the text through the redirect without putting it in server
// request URLs. App.jsx consumes it before the sign-in screen is mounted.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'POST' || request.url !== new URL('/share-entry', self.location.origin).href) return;
  event.respondWith((async () => {
    const form = await request.formData();
    const fields = new URLSearchParams();
    for (const key of ['title', 'text', 'url']) {
      const value = form.get(key);
      if (typeof value === 'string' && value) fields.set(key, value);
    }
    const target = new URL('/', self.location.origin);
    target.hash = 'share?' + fields.toString();
    return Response.redirect(target, 303);
  })());
});
