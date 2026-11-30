import * as SecureStore from 'expo-secure-store';
import type { TokenStorage } from './storage';

/**
 * Native implementation: Keychain on iOS, EncryptedSharedPreferences on
 * Android.
 *
 * SecureStore is only reliable for values up to 2048 bytes, and a Supabase
 * session (two tokens plus the user object, more so with OAuth metadata) is
 * routinely larger. Values are therefore split across `<key>.0 … <key>.n-1`
 * with the count in `<key>.n`. 500 characters stays under the limit even if
 * every character is 4 bytes of UTF-8.
 */
const CHUNK = 500;

const countKey = (key: string) => `${key}.n`;
const chunkKey = (key: string, i: number) => `${key}.${i}`;

async function readCount(key: string): Promise<number> {
  const raw = await SecureStore.getItemAsync(countKey(key));
  const n = raw === null ? 0 : Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

async function removeChunks(key: string, from: number, to: number): Promise<void> {
  for (let i = from; i < to; i++) {
    await SecureStore.deleteItemAsync(chunkKey(key, i));
  }
}

export const storage: TokenStorage = {
  async getItem(key) {
    try {
      const n = await readCount(key);
      // Values written before chunking existed live under the bare key.
      if (n === 0) return await SecureStore.getItemAsync(key);

      let value = '';
      for (let i = 0; i < n; i++) {
        const part = await SecureStore.getItemAsync(chunkKey(key, i));
        // A torn write: treat as absent rather than hand back half a token.
        if (part === null) return null;
        value += part;
      }
      return value;
    } catch {
      return null;
    }
  },

  async setItem(key, value) {
    const previous = await readCount(key);
    const parts: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK) parts.push(value.slice(i, i + CHUNK));
    if (parts.length === 0) parts.push('');

    for (let i = 0; i < parts.length; i++) {
      await SecureStore.setItemAsync(chunkKey(key, i), parts[i]!);
    }
    // The count is written last, so a reader never sees more chunks than exist.
    await SecureStore.setItemAsync(countKey(key), String(parts.length));
    await removeChunks(key, parts.length, previous);
    await SecureStore.deleteItemAsync(key);
  },

  async removeItem(key) {
    const n = await readCount(key);
    await SecureStore.deleteItemAsync(countKey(key));
    await removeChunks(key, 0, n);
    await SecureStore.deleteItemAsync(key);
  },
};

export type { TokenStorage };
