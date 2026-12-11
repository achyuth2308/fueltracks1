// Tiny in-memory "show last data first" cache (cleared on page reload and
// keyed by the current login token, so another user can never see it).
const store = new Map();
const scope = () => (localStorage.getItem('token') || '').slice(-24);
export const swrGet = (key) => {
  const e = store.get(scope() + '|' + key);
  return e ? e.v : undefined;
};
export const swrSet = (key, value) => { store.set(scope() + '|' + key, { v: value }); };
