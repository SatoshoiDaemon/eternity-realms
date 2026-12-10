import type { EffectDefinition } from '../content/schema';
import type { AuraEgoEffect } from '../domain/energy-progression';

export function appendAuraEgoEffect(
  effects: AuraEgoEffect[],
  status?: EffectDefinition & { payload: Record<string, unknown> },
): AuraEgoEffect[] {
  if (!status) return effects;
  return [
    ...effects,
    {
      id: status.id,
      category: String(status.payload.family),
      potency: 1,
      counter: 1,
    },
  ];
}
