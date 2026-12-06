import type { CombatState } from '../combat/types';
import type { EffectDefinition } from '../content/schema';
import { t, type TranslationKey } from './i18n';

interface CombatStatusPanelProps {
  combat: CombatState;
  effectDefinitions: ReadonlyMap<string, EffectDefinition>;
}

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

export function CombatStatusPanel({ combat, effectDefinitions }: CombatStatusPanelProps) {
  const actorsById = new Map(combat.actors.map((actor) => [actor.id, actor]));
  const visibleActors = combat.actors.filter(
    (actor) => (actor.effects?.length ?? 0) > 0 || actor.racialForm !== undefined,
  );

  return (
    <section className="combat-status-panel" aria-labelledby="combat-status-heading">
      <h4 id="combat-status-heading">{t('combat.status.heading')}</h4>
      {visibleActors.length === 0 ? (
        <p>{t('combat.status.empty')}</p>
      ) : (
        <div className="combat-status-actors">
          {visibleActors.map((actor) => {
            const effects = actor.effects ?? [];
            return (
              <article key={actor.id} className="combat-status-actor">
                <h5>{actor.name}</h5>
                {actor.racialForm !== undefined && (
                  <p className="combat-status-form">
                    {t('combat.status.form')}: {actor.racialForm}
                  </p>
                )}
                {effects.length === 0 ? (
                  <p>{t('combat.status.actorEmpty')}</p>
                ) : (
                  <ul className="combat-status-list">
                    {effects.map((effect, index) => {
                      const definition = effectDefinitions.get(effect.id);
                      const sourceActor = effect.sourceActorId
                        ? (actorsById.get(effect.sourceActorId)?.name ?? effect.sourceActorId)
                        : undefined;
                      const potency =
                        effect.potency === undefined || effect.potency === 0 ? 1 : effect.potency;
                      const duration =
                        effect.counter === undefined
                          ? t('combat.status.noExpiration')
                          : durationText(effect.counter, durationUnit(definition));
                      const lifetime = effect.persistent
                        ? t('combat.status.persistent')
                        : effect.combatOnly
                          ? t('combat.status.combatOnly')
                          : t('combat.status.temporary');

                      return (
                        <li key={`${effect.id}:${effect.sourceActorId ?? 'sem-origem'}:${index}`}>
                          <strong>
                            {definition?.name ?? effect.id} · {effect.category}
                          </strong>
                          <span>
                            {t('combat.status.potency')} {potency} · {duration}
                            {sourceActor ? ` · ${t('combat.status.origin')} ${sourceActor}` : ''}
                          </span>
                          <span>{lifetime}</span>
                          {definition?.description && <small>{definition.description}</small>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
