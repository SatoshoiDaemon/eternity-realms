import type { RaceDefinition } from '../content/schema';
import { getActiveRacialCombatShutdown } from '../domain/racial-combat-shutdown';
import type { Character } from '../domain/types';

interface RacialCombatShutdownPanelProps {
  character: Character;
  race: RaceDefinition;
  nowMs: number;
}

export function RacialCombatShutdownPanel({
  character,
  race,
  nowMs,
}: RacialCombatShutdownPanelProps) {
  const shutdown = getActiveRacialCombatShutdown(character, race, nowMs);
  if (!shutdown) return null;

  const remainingMinutes = Math.ceil(shutdown.remainingMs / 60_000);
  const remainingHours = Math.floor(remainingMinutes / 60);
  const remainingLabel =
    remainingHours > 0
      ? `${remainingHours} h ${remainingMinutes % 60} min`
      : `${remainingMinutes} min`;
  const untilLabel = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(shutdown.untilMs);

  return (
    <section className="racial-trait-group" role="status" aria-label={shutdown.label}>
      <h3>{shutdown.label}</h3>
      <p>{shutdown.description}</p>
      <p>
        Personagem inativo até {untilLabel} UTC · Tempo restante: {remainingLabel}.
      </p>
    </section>
  );
}
