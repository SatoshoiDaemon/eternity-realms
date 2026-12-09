import { describe, expect, it } from 'vitest';
import {
  applyDeviceSettings,
  defaultDeviceSettings,
  DEVICE_SETTINGS_KEY,
  loadDeviceSettings,
  saveDeviceSettings,
} from './device-settings';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

describe('persistent device settings', () => {
  it('uses defaults when no device preference exists', () => {
    expect(loadDeviceSettings(new MemoryStorage())).toEqual(defaultDeviceSettings);
  });

  it('loads persisted choices and fills omitted fields with defaults', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ theme: 'dark', fontScale: 1.15, notifications: { missions: false } }),
    );

    expect(loadDeviceSettings(storage)).toMatchObject({
      theme: 'dark',
      fontScale: 1.15,
      notifications: { missions: false, sessionComplete: true, rewards: true, queueIdle: true },
      language: 'pt-BR',
      musicVolume: 0.18,
      effectsVolume: 0.24,
      audioMixVersion: 2,
    });
  });

  it('migrates the former default mix without replacing explicitly versioned volume choices', () => {
    const legacyDefaults = new MemoryStorage();
    legacyDefaults.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ musicVolume: 0.35, effectsVolume: 0.7 }),
    );
    expect(loadDeviceSettings(legacyDefaults)).toMatchObject({
      musicVolume: 0.18,
      effectsVolume: 0.24,
      audioMixVersion: 2,
    });

    const chosenVolumes = new MemoryStorage();
    chosenVolumes.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ musicVolume: 0.35, effectsVolume: 0.7, audioMixVersion: 2 }),
    );
    expect(loadDeviceSettings(chosenVolumes)).toMatchObject({
      musicVolume: 0.35,
      effectsVolume: 0.7,
      audioMixVersion: 2,
    });
  });

  it('migrates legacy themes to Golden Frontier while preserving unrelated preferences', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ theme: 'gruvbox', fontScale: 1.2, verboseLogs: true }),
    );
    expect(loadDeviceSettings(storage)).toMatchObject({
      theme: 'system',
      fontScale: 1.2,
      verboseLogs: true,
    });
  });

  it('falls back safely for malformed, invalid, or unavailable storage', () => {
    const malformed = new MemoryStorage();
    malformed.setItem(DEVICE_SETTINGS_KEY, '{');
    const invalid = new MemoryStorage();
    invalid.setItem(DEVICE_SETTINGS_KEY, JSON.stringify({ theme: 'unknown' }));
    const array = new MemoryStorage();
    array.setItem(DEVICE_SETTINGS_KEY, '[]');
    const nil = new MemoryStorage();
    nil.setItem(DEVICE_SETTINGS_KEY, 'null');

    expect(loadDeviceSettings(malformed)).toEqual(defaultDeviceSettings);
    expect(loadDeviceSettings(invalid)).toEqual(defaultDeviceSettings);
    expect(loadDeviceSettings(array)).toEqual(defaultDeviceSettings);
    expect(loadDeviceSettings(nil)).toEqual(defaultDeviceSettings);
    expect(
      loadDeviceSettings({
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {},
      }),
    ).toEqual(defaultDeviceSettings);
  });

  it('persists validated settings independently of character saves', () => {
    const storage = new MemoryStorage();
    const settings = { ...defaultDeviceSettings, theme: 'dark' as const, developerMode: true };
    saveDeviceSettings(settings, storage);

    expect(JSON.parse(storage.getItem(DEVICE_SETTINGS_KEY) ?? '{}')).toEqual(settings);
    expect(loadDeviceSettings(storage)).toEqual(settings);
    expect(() => saveDeviceSettings({ ...settings, fontScale: 5 }, storage)).toThrow();
  });

  it('applies theme, motion, font size, and effect strength as semantic root tokens', () => {
    const root = document.createElement('html');
    applyDeviceSettings(
      {
        ...defaultDeviceSettings,
        theme: 'light',
        motion: 'reduced',
        fontScale: 1.2,
        effectsIntensity: 35,
      },
      root,
    );

    expect(root.dataset.theme).toBe('light');
    expect(root.dataset.motion).toBe('reduced');
    expect(root.style.getPropertyValue('--font-scale')).toBe('1.2');
    expect(root.style.getPropertyValue('--effects-intensity')).toBe('0.35');
  });
});
