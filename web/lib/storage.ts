/** The browser's storage, which people can switch off. Then nothing is remembered, and the rest still works. */
export const storage = {
  get(key: string) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Nothing to do. */ } },
  remove(key: string) { try { localStorage.removeItem(key); } catch { /* Nothing to do. */ } },
};
