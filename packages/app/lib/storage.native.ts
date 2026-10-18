import * as SecureStore from 'expo-secure-store';
import type { TokenStorage } from './storage';

/** Native implementation: Keychain on iOS, EncryptedSharedPreferences on Android. */
export const storage: TokenStorage = {
  async getItem(key) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  },
  async setItem(key, value) {
    await SecureStore.setItemAsync(key, value);
  },
  async removeItem(key) {
    await SecureStore.deleteItemAsync(key);
  },
};

export type { TokenStorage };
