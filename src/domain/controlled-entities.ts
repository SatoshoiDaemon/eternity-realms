import { z } from 'zod';
import type { CombatActor } from '../combat/types';

const combatActorSnapshotSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    speciesId: z.string(),
    tags: z.array(z.string()),
    side: z.string(),
    attributes: z.record(z.string(), z.number()),
    hp: z.object({ current: z.number(), maximum: z.number() }),
    tenacity: z.object({ current: z.number(), maximum: z.number() }),
    energy: z.record(z.string(), z.number()),
    equipment: z.array(z.unknown()),
    actions: z.array(z.unknown()),
    effects: z.array(z.record(z.string(), z.unknown())),
    policy: z.object({ id: z.string(), rules: z.array(z.unknown()) }),
    actionPriority: z.array(z.string()),
    mitigation: z.object({ physical: z.number(), magical: z.number() }),
    position: z.object({ x: z.number(), y: z.number() }),
    state: z.enum(['ready', 'alive', 'dead']),
    nextEventAt: z.number(),
  })
  .passthrough();

/** Restores only living allies saved by persistent transforms, clearing encounter-only state. */
export function loadControlledCombatants(value: unknown): CombatActor[] {
  if (!Array.isArray(value)) return [];
  const parsed = value.flatMap((entry) => {
    const actor = combatActorSnapshotSchema.safeParse(entry);
    return actor.success ? [actor.data] : [];
  });
  const seen = new Set<string>();
  return parsed
    .map((actor) => actor as unknown as CombatActor)
    .filter((actor) => actor.side === 'party' && actor.state !== 'dead')
    .filter((actor) => {
      if (seen.has(actor.id)) return false;
      seen.add(actor.id);
      return true;
    })
    .map((actor) => ({
      ...structuredClone(actor),
      side: 'party',
      state: 'ready',
      nextEventAt: 0,
      actionsTaken: 0,
      actionUseCounts: {},
      tagUseCounts: {},
      tagUseAtActionCounts: {},
      tagHitCounts: {},
      statusApplicationCounts: {},
      effects: actor.effects
        .filter((effect) => effect.persistent)
        .map((effect) => structuredClone(effect)),
    }));
}
