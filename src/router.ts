export type Route = 'home' | 'training' | 'history' | 'settings' | 'offline';

export function navigate(route: Route) {
  if (location.hash === `#${route}`) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = route;
}
