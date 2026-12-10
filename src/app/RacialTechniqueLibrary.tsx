import type { EnergyDefinition, RaceDefinition, SystemDefinition } from '../content/schema';
import { getRacialTechniqueLibraryStatus } from '../domain/racial-technique-library';
import type { Character } from '../domain/types';

export interface RacialTechniqueLibraryProps {
  character: Character;
  race: RaceDefinition | undefined;
  definition: EnergyDefinition | undefined;
  systems?: Map<string, SystemDefinition>;
  unaffiliatedDefinition?: EnergyDefinition;
  now: number;
  onLearn: (techniqueId: string) => void;
}

function inactiveMessage(
  reason: Exclude<
    NonNullable<ReturnType<typeof getRacialTechniqueLibraryStatus>>['reason'],
    undefined
  >,
  energyPath: string,
): string {
  switch (reason) {
    case 'character-race':
      return 'Esta Biblioteca pertence a outra raça.';
    case 'energy-path':
      return `Requer o caminho energético ${energyPath}.`;
    case 'energy-definition':
      return 'O registro do caminho energético não está disponível.';
    case 'racial-element':
      return 'Selecione um elemento racial para listar os feitiços elegíveis.';
    case 'unowned-element':
      return 'O elemento racial precisa estar entre as afinidades selecionadas.';
  }
}

export function RacialTechniqueLibrary({
  character,
  race,
  definition,
  systems = new Map(),
  unaffiliatedDefinition,
  now,
  onLearn,
}: RacialTechniqueLibraryProps) {
  if (!race?.racialMechanics?.techniqueLibrary) return null;
  const status = getRacialTechniqueLibraryStatus(
    character,
    race,
    definition,
    now,
    systems,
    unaffiliatedDefinition,
  )!;
  const { config } = status;

  return (
    <fieldset className="energy-choice-group racial-technique-library">
      <legend>{config.name}</legend>
      <p>{config.description}</p>
      <p className="muted">
        Uso semanal: {status.usedThisWeek}/{status.weeklyLimit} · Semana de {status.weekStart}
        {status.selectedElement ? ` · Elemento: ${status.selectedElement}` : ''}
      </p>
      {!status.active ? (
        <p className="muted" role="status">
          {inactiveMessage(status.reason!, config.energyPath)}
        </p>
      ) : status.remainingUses <= 0 ? (
        <p className="muted" role="status">
          Limite semanal atingido; novos feitiços ficam disponíveis na próxima semana.
        </p>
      ) : status.learnableTechniques.length === 0 ? (
        <p className="muted" role="status">
          Nenhum feitiço novo atende às afinidades, ao nível e aos requisitos atuais.
        </p>
      ) : (
        <details className="racial-trait-group">
          <summary>Feitiços que podem ser aprendidos ({status.learnableTechniques.length})</summary>
          <ul>
            {status.learnableTechniques.map(({ id, action }) => (
              <li key={id}>
                <span>{action.name}</span>
                <button
                  className="secondary-button"
                  type="button"
                  aria-label={`Aprender ${action.name}`}
                  onClick={() => onLearn(id)}
                >
                  Aprender
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {status.learnedTechniqueIds.length > 0 && (
        <div className="racial-trait-group">
          <p>Feitiços aprendidos por Biblioteca</p>
          <ul>
            {status.learnedTechniqueIds.map((id) => (
              <li key={id}>
                {definition?.techniques?.find((technique) => technique.id === id)?.action.name ??
                  'Feitiço indisponível neste conteúdo'}
              </li>
            ))}
          </ul>
        </div>
      )}
    </fieldset>
  );
}
