import * as Location from 'expo-location';
import { api } from './api';

export type LocationPermission = 'unknown' | 'granted' | 'denied' | 'unavailable';

export interface LocationFix {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
}

/**
 * Asks for foreground location. Callers are expected to have explained *why*
 * on screen first -- this only raises the OS prompt.
 */
export async function requestPermission(): Promise<LocationPermission> {
  try {
    const existing = await Location.getForegroundPermissionsAsync();
    if (existing.granted) return 'granted';
    if (!existing.canAskAgain) return 'denied';
    const asked = await Location.requestForegroundPermissionsAsync();
    return asked.granted ? 'granted' : 'denied';
  } catch {
    return 'unavailable';
  }
}

export async function currentPermission(): Promise<LocationPermission> {
  try {
    const existing = await Location.getForegroundPermissionsAsync();
    if (existing.granted) return 'granted';
    return existing.canAskAgain ? 'unknown' : 'denied';
  } catch {
    return 'unavailable';
  }
}

export async function readFix(): Promise<LocationFix | null> {
  try {
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracyM: Math.max(0, Math.round(position.coords.accuracy ?? 50)),
      capturedAt: new Date(position.timestamp || Date.now()).toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Reads a fix and hands it to the API. Returns the fix on success, null when
 * the user has not granted permission or the device could not produce one.
 * Never throws -- a failed ping must not break the screen that called it.
 */
export async function pushLocation(options: { ask?: boolean } = {}): Promise<LocationFix | null> {
  const permission = options.ask ? await requestPermission() : await currentPermission();
  if (permission !== 'granted') return null;
  const fix = await readFix();
  if (!fix) return null;
  try {
    await api.putLocation(fix);
  } catch {
    return fix;
  }
  return fix;
}
