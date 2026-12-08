export type Route = 'home' | 'train' | 'training' | 'history' | 'session' | 'settings' | 'offline';

export function parseHash(): { route: Route; params: URLSearchParams } {
  const raw = location.hash.slice(1) || 'home';
  const [name, query = ''] = raw.split('?');
  return { route: (name || 'home') as Route, params: new URLSearchParams(query) };
}

export function navigate(route: Route, params?: Record<string, string | number>) {
  const q = params ? '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString() : '';
  const target = `#${route}${q}`;
  if (location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = target;
}
