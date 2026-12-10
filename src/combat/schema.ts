import { z } from 'zod';

const originSchema = z.object({
  kind: z.enum(['weapon', 'ability', 'item', 'class', 'race', 'effect', 'node', 'mod']),
  id: z.string().trim().min(1),
});

const damageSchema = z.object({
  amount: z.number().int().nonnegative().safe(),
  channel: z.enum(['physical', 'magical', 'true']),
  subtype: z.enum(['cutting', 'piercing', 'crushing', 'other']).optional(),
  element: z.string().optional(),
  properties: z.array(z.string()),
  origin: originSchema,
  attributeScaling: z
    .object({
      attribute: z.string().trim().min(1),
      perPoint: z.number().finite(),
      baseValue: z.number().finite(),
    })
    .optional(),
  modifiers: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        interactionId: z.string().trim().min(1).optional(),
        operation: z.enum(['add', 'multiply']),
        value: z.number().finite(),
        potency: z.number().finite().nonnegative(),
        origin: originSchema,
      }),
    )
    .optional(),
});

const combatBarsSchema = z.object({
  current: z.number().int().nonnegative().safe(),
  maximum: z.number().int().positive().safe(),
});

export const CombatSummonSpecSchema = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    speciesId: z.string().trim().min(1),
    tags: z.array(z.string().trim().min(1)),
    inheritActor: z
      .object({
        identity: z.boolean().optional(),
        tags: z.boolean().optional(),
        attributes: z.object({ multiplier: z.number().finite().nonnegative() }).optional(),
      })
      .optional(),
    attributes: z
      .object({
        vigor: z.number().finite(),
        resistance: z.number().finite(),
        speed: z.number().int().positive().safe(),
        dexterity: z.number().finite(),
        precision: z.number().finite(),
        strength: z.number().finite(),
      })
      .catchall(z.number().finite()),
    hp: combatBarsSchema,
    massKg: z.number().finite().nonnegative().safe().optional(),
    heightMeters: z.number().finite().positive().optional(),
    tenacity: z.object({
      current: z.number().int().nonnegative().safe(),
      maximum: z.number().int().nonnegative().safe(),
    }),
    energy: z.record(z.string(), z.number().finite()),
    damage: damageSchema,
    intervalMs: z.number().int().positive().safe(),
    accuracy: z.number().finite().min(0).max(1),
    maxUsesPerTarget: z.number().int().positive().safe().optional(),
    mitigation: z.object({
      physical: z.number().finite().min(0).max(1),
      magical: z.number().finite().min(0).max(1),
    }),
    positionOffset: z.object({ x: z.number().finite(), y: z.number().finite() }),
  })
  .passthrough();

export const CombatMountSpecSchema = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    speciesId: z.string().trim().min(1),
    tags: z.array(z.string().trim().min(1)),
    riderTags: z.array(z.string().trim().min(1)),
    speedMultiplier: z.number().finite().positive(),
  })
  .passthrough();
