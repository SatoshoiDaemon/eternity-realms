import type { CombatState } from '../combat/types';
import type { EffectDefinition } from '../content/schema';
import { t } from './i18n';
import { combatStatusDuration, combatStatusPotency } from './combat-status-format';

interface CombatStatusPanelProps {
  combat: CombatState;
  effectDefinitions: ReadonlyMap<string, EffectDefinition>;
}

export function CombatStatusPanel({ combat, effectDefinitions }: CombatStatusPanelProps) {
  const actorsById = new Map(combat.actors.map((actor) => [actor.id, actor]));
  const visibleActors = combat.actors.filter(
    (actor) =>
      (actor.effects?.length ?? 0) > 0 ||
      actor.racialForm !== undefined ||
      actor.heightMeters !== undefined ||
      actor.mount !== undefined,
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
                {actor.heightMeters !== undefined && (
                  <p className="combat-status-form">
                    Altura: {actor.heightMeters.toLocaleString('pt-BR')} m
                  </p>
                )}
                {actor.mount !== undefined && (
                  <p className="combat-status-form">
                    {t('combat.status.mount')}: {actor.mount.name} · {t('combat.status.mountSpeed')}{' '}
                    {actor.mount.speed.toLocaleString('pt-BR')} (×
                    {actor.mount.speedMultiplier.toLocaleString('pt-BR')})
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
                      const potency = combatStatusPotency(effect.potency);
                      const duration =
                        effect.counter === undefined
                          ? t('combat.status.noExpiration')
                          : combatStatusDuration(effect.counter, definition);
                      const lifetime = effect.combatOnly
                        ? t('combat.status.combatOnly')
                        : effect.persistent
                          ? t('combat.status.persistent')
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
