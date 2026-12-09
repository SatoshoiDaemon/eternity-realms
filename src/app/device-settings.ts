import { z } from 'zod';

export const DEVICE_SETTINGS_KEY = 'eternity-realms:device-settings:v1';
const AUDIO_MIX_VERSION = 2;
const LEGACY_DEFAULT_MUSIC_VOLUME = 0.35;
const LEGACY_DEFAULT_EFFECTS_VOLUME = 0.7;
export const DEFAULT_MUSIC_VOLUME = 0.18;
export const DEFAULT_EFFECTS_VOLUME = 0.24;

export const themeIds = ['system', 'light', 'dark'] as const;
export type ThemeId = (typeof themeIds)[number];

export const DeviceSettingsSchema = z.object({
  theme: z.enum(themeIds).default('system'),
  fontScale: z.number().min(0.85).max(1.3).default(1),
  motion: z.enum(['full', 'reduced', 'off']).default('full'),
  effectsIntensity: z.number().int().min(0).max(100).default(80),
  musicEnabled: z.boolean().default(true),
  effectsEnabled: z.boolean().default(true),
  musicVolume: z.number().min(0).max(1).default(DEFAULT_MUSIC_VOLUME),
  effectsVolume: z.number().min(0).max(1).default(DEFAULT_EFFECTS_VOLUME),
  audioMixVersion: z.number().int().min(1).default(AUDIO_MIX_VERSION),
  language: z.literal('pt-BR').default('pt-BR'),
  notifications: z
    .object({
      sessionComplete: z.boolean().default(true),
      queueIdle: z.boolean().default(true),
      rewards: z.boolean().default(true),
      missions: z.boolean().default(true),
    })
    .default({ sessionComplete: true, queueIdle: true, rewards: true, missions: true }),
  backup: z
    .object({
      frequency: z.enum(['off', 'daily', 'weekly']).default('off'),
      retention: z.number().int().min(1).max(30).default(7),
    })
    .default({ frequency: 'off', retention: 7 }),
  updateChannel: z.enum(['stable', 'preview']).default('stable'),
  developerMode: z.boolean().default(false),
  verboseLogs: z.boolean().default(false),
});

export type DeviceSettings = z.infer<typeof DeviceSettingsSchema>;

export const defaultDeviceSettings: DeviceSettings = DeviceSettingsSchema.parse({});

export interface StoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadDeviceSettings(storage: StoragePort): DeviceSettings {
  try {
    const value = storage.getItem(DEVICE_SETTINGS_KEY);
    if (value === null) return defaultDeviceSettings;
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return defaultDeviceSettings;
    }
    const previous = parsed as Record<string, unknown>;
    const theme = ['system', 'light', 'dark'].includes(String(previous.theme))
      ? previous.theme
      : 'system';
    const storedMixVersion =
      typeof previous.audioMixVersion === 'number' ? previous.audioMixVersion : 1;
    const hadUnchangedLegacyDefaults =
      storedMixVersion < AUDIO_MIX_VERSION &&
      previous.musicVolume === LEGACY_DEFAULT_MUSIC_VOLUME &&
      previous.effectsVolume === LEGACY_DEFAULT_EFFECTS_VOLUME;
    return DeviceSettingsSchema.parse({
      ...previous,
      theme,
      audioMixVersion: AUDIO_MIX_VERSION,
      ...(hadUnchangedLegacyDefaults
        ? {
            musicVolume: DEFAULT_MUSIC_VOLUME,
            effectsVolume: DEFAULT_EFFECTS_VOLUME,
          }
        : {}),
    });
  } catch {
    return defaultDeviceSettings;
  }
}

export function saveDeviceSettings(settings: DeviceSettings, storage: StoragePort): void {
  storage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(DeviceSettingsSchema.parse(settings)));
}

export function applyDeviceSettings(settings: DeviceSettings, root: HTMLElement): void {
  root.dataset.theme = settings.theme;
  root.dataset.motion = settings.motion;
  root.style.setProperty('--font-scale', String(settings.fontScale));
  root.style.setProperty('--effects-intensity', String(settings.effectsIntensity / 100));
}
