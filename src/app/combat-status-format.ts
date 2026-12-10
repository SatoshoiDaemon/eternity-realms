import type { EffectDefinition } from '../content/schema';
import { t, type TranslationKey } from './i18n';

function durationUnit(definition: EffectDefinition | undefined): 'turns' | 'seconds' {
  const mechanics = definition?.payload.mechanics;
  const unit =
    typeof mechanics === 'object' && mechanics !== null && 'durationUnit' in mechanics
      ? (mechanics as { durationUnit?: unknown }).durationUnit
      : undefined;
  return unit === 'seconds' ? 'seconds' : 'turns';
}

function durationText(counter: number, unit: 'turns' | 'seconds'): string {
  const value = counter === 0 ? 1 : counter;
  const unitKey: TranslationKey =
    unit === 'seconds'
      ? value === 1
        ? 'combat.status.second.one'
        : 'combat.status.second.many'
      : value === 1
        ? 'combat.status.turn.one'
        : 'combat.status.turn.many';
  return `${t('combat.status.duration')} ${value} ${t(unitKey)}`;
}

export function combatStatusPotency(potency: number | undefined): number {
  return potency === undefined || potency === 0 ? 1 : potency;
}

export function combatStatusDuration(counter: number, definition?: EffectDefinition): string {
  return durationText(counter, durationUnit(definition));
}
