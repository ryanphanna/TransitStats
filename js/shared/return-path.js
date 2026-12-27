// Where to send a visitor after sign-in. Only same-site paths are accepted,
// so a crafted ?next= link can't bounce someone to another site.
export function safeReturnPath(search, fallback = '/dashboard') {
  const next = new URLSearchParams(search).get('next');
  return next && /^\/[A-Za-z0-9_\-/]*$/.test(next) && !next.startsWith('//') ? next : fallback;
}

export function loginUrlFor(pathname) {
  return `/?next=${encodeURIComponent(pathname)}`;
}

// Where a sign-in email's link opens: a page of ours that can finish the sign-in, which is the
// import page or the sign-in card. Built from checked parts, so nothing else in `path` survives.
export function safeEmailLinkPath(path) {
  const [pathname, search] = String(path || '').split('?');
  return /^\/import(\/presto)?$/.test(pathname) ? pathname : loginUrlFor(safeReturnPath(search));
}
