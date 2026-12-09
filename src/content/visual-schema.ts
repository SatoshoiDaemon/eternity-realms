import { z } from 'zod';

export const ART_FAMILIES = [
  'equipment',
  'resources',
  'characters',
  'creatures',
  'energies',
  'effects',
  'buildings',
  'terrain',
  'symbols',
  'ornamentation',
] as const;

export const VisualAssetSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  family: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9:._-]*$/),
  motif: z.string().trim().min(1),
  paletteRole: z.string().trim().min(1),
  seedOffset: z.number().int().default(0),
  silhouette: z.enum(['angular', 'organic', 'radiant', 'ruined']).default('angular'),
});

export const AudioCueSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  kind: z.enum(['music', 'interaction', 'combat', 'environment', 'reward']),
  motif: z.string().trim().min(1),
  scale: z.enum(['dorian', 'lydian', 'aeolian', 'pentatonic', 'major']).default('dorian'),
  tempo: z.number().int().min(45).max(180).default(92),
  instrument: z.enum(['plucked', 'bell', 'flute', 'drum', 'synth']).default('plucked'),
});

export type VisualAssetDefinition = z.infer<typeof VisualAssetSchema>;
export type AudioCueDefinition = z.infer<typeof AudioCueSchema>;
