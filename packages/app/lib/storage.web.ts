import type { TokenStorage } from './storage';

/**
 * Web implementation. `localStorage` throws in private-mode Safari and in
 * some embedded webviews, so every access is guarded and degrades to memory.
 */
const memory = new Map<string, string>();

function local(): Storage | null {
  try {
    const s = globalThis.localStorage;
    // Touch it: some browsers only throw on access, not on lookup.
    s.getItem('__probe__');
    return s;
  } catch {
    return null;
  }
}

export const storage: TokenStorage = {
  async getItem(key) {
    const s = local();
    if (!s) return memory.get(key) ?? null;
    try {
      return s.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  },
  async setItem(key, value) {
    memory.set(key, value);
    try {
      local()?.setItem(key, value);
    } catch {
      /* memory copy is enough for this session */
    }
  },
  async removeItem(key) {
    memory.delete(key);
    try {
      local()?.removeItem(key);
    } catch {
      /* nothing to do */
    }
  },
};

export type { TokenStorage };
