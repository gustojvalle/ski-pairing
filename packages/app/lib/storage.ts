/**
 * Token storage. Metro picks `storage.web.ts` on web (localStorage) and
 * `storage.native.ts` on iOS/Android (expo-secure-store). This file is the
 * type surface both implementations satisfy, and an in-memory fallback for
 * any platform that has neither.
 */
export interface TokenStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const memory = new Map<string, string>();

export const storage: TokenStorage = {
  async getItem(key) {
    return memory.get(key) ?? null;
  },
  async setItem(key, value) {
    memory.set(key, value);
  },
  async removeItem(key) {
    memory.delete(key);
  },
};
