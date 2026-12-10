import type { EnergyDefinition, SystemDefinition } from '../content/schema';
import { getSkillAndTechniqueRequirementMultiplier } from '../domain/character-requirements';
import { getAvailableEnergyTechniques } from '../domain/energy-progression';
import type { Character } from '../domain/types';

type Technique = NonNullable<EnergyDefinition['techniques']>[number];

interface MasteryRequirement {
  affinity: string;
  name: string;
  current: number;
  required: number;
}

interface ManaUnlock {
  state: 'available' | 'progress' | 'affinities' | 'unimplemented';
  requirements: MasteryRequirement[];
  techniqueNames: string[];
}

export interface ManaProgressionProps {
  character: Character;
  definition: EnergyDefinition | undefined;
  systems?: Map<string, SystemDefinition>;
  unaffiliatedDefinition?: EnergyDefinition;
}

function validMastery(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function sameAffinities(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((affinity) => right.includes(affinity));
}

function findCombinationTechniques(
  combination: NonNullable<EnergyDefinition['combinations']>[number],
  techniques: Technique[],
): Technique[] {
  return techniques.filter(
    (technique) =>
      technique.stage === (combination.stage ?? 'intermediate') &&
      sameAffinities(technique.requiredAffinities, combination.ingredients),
  );
}

function findEvolutionTechniques(
  evolution: NonNullable<EnergyDefinition['evolutions']>[number],
  techniques: Technique[],
): Technique[] {
  return techniques.filter(
    (technique) =>
      technique.stage === evolution.stage &&
      sameAffinities(technique.requiredAffinities, [evolution.affinity]) &&
      technique.action.name === evolution.result,
  );
}

function getUnlock(
  character: Character,
  ingredientIds: string[],
  techniques: Technique[],
  availableTechniqueIds: Set<string>,
  affinityNames: Map<string, string>,
  requirementMultiplier: number,
): ManaUnlock {
  const requiredByAffinity = new Map<string, number>();
  for (const technique of techniques) {
    for (const [key, rawRequirement] of Object.entries(technique.requiredMastery ?? {})) {
      const affinityId = key.startsWith('mana:') ? key.slice('mana:'.length) : key;
      const required = Math.floor(rawRequirement * requirementMultiplier);
      requiredByAffinity.set(
        affinityId,
        Math.max(requiredByAffinity.get(affinityId) ?? 0, required),
      );
    }
  }
  const requirements = [...requiredByAffinity]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([affinity, required]) => ({
      affinity,
      name: affinityNames.get(affinity) ?? affinity,
      current: validMastery(character.energy.mastery?.[`mana:${affinity}`]),
      required,
    }));
  const selected = new Set(character.energy.affinities ?? []);
  const hasRequiredAffinities = ingredientIds.every((affinity) => selected.has(affinity));
  const hasUnlockedTechnique = techniques.some(({ id }) => availableTechniqueIds.has(id));
  const state: ManaUnlock['state'] =
    techniques.length === 0
      ? 'unimplemented'
      : hasUnlockedTechnique
        ? 'available'
        : hasRequiredAffinities
          ? 'progress'
          : 'affinities';
  return {
    state,
    requirements,
    techniqueNames: techniques.map(({ action }) => action.name),
  };
}

function stateLabel(state: ManaUnlock['state']): string {
  switch (state) {
    case 'available':
      return 'Desbloqueada';
    case 'progress':
      return 'Em progresso';
    case 'affinities':
      return 'Afinidades pendentes';
    case 'unimplemented':
      return 'Técnica não registrada';
  }
}

function formatRequirements(requirements: MasteryRequirement[]): string {
  return requirements
    .map(({ name, required, current }) => `${name} ${required} (atual ${current})`)
    .join(' · ');
}

function ingredientNames(ingredientIds: string[], affinityNames: Map<string, string>): string {
  return ingredientIds.map((id) => affinityNames.get(id) ?? id).join(' + ');
}

function stageName(stage: NonNullable<EnergyDefinition['evolutions']>[number]['stage']): string {
  if (stage === 'intermediate') return 'Intermediária';
  if (stage === 'advanced') return 'Avançada';
  return 'Desperta';
}

export function ManaProgression({
  character,
  definition,
  systems = new Map(),
  unaffiliatedDefinition,
}: ManaProgressionProps) {
  if (!definition) {
    return <p role="status">Progressão de Mana indisponível.</p>;
  }

  const affinities = definition.affinities ?? [];
  const techniques = definition.techniques ?? [];
  const affinityNames = new Map(affinities.map(({ id, name }) => [id, name]));
  const availableTechniqueIds = new Set(
    getAvailableEnergyTechniques(character, definition, systems, unaffiliatedDefinition).map(
      ({ id }) => id,
    ),
  );
  const requirementMultiplier = getSkillAndTechniqueRequirementMultiplier(
    character,
    systems,
    unaffiliatedDefinition,
  );

  return (
    <section className="mana-progression" aria-label="Progressão de Mana">
      <section aria-labelledby="mana-affinities-heading">
        <h3 id="mana-affinities-heading">Afinidades e maestria</h3>
        {affinities.length ? (
          <ul className="mana-progress-list">
            {affinities.map(({ id, name }) => {
              const selected = (character.energy.affinities ?? []).includes(id);
              const mastery = validMastery(character.energy.mastery?.[`mana:${id}`]);
              return (
                <li data-testid="mana-affinity" key={id}>
                  <strong>{name}</strong>
                  <span>{selected ? 'Selecionada' : 'Não selecionada'}</span>
                  <small>Maestria atual: {mastery}</small>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">Nenhuma afinidade registrada.</p>
        )}
      </section>

      <section aria-labelledby="mana-combinations-heading">
        <h3 id="mana-combinations-heading">Combinações elementais</h3>
        {definition.combinations?.length ? (
          <ul className="mana-progress-list mana-technique-list">
            {definition.combinations.map((combination) => {
              const matchedTechniques = findCombinationTechniques(combination, techniques);
              const unlock = getUnlock(
                character,
                combination.ingredients,
                matchedTechniques,
                availableTechniqueIds,
                affinityNames,
                requirementMultiplier,
              );
              const result =
                combination.result ?? combination.candidates?.join(' / ') ?? combination.id;
              return (
                <li
                  data-testid={`mana-combination-${combination.id}`}
                  data-state={unlock.state}
                  key={combination.id}
                  aria-label={`${result}: ${stateLabel(unlock.state)}`}
                >
                  <strong>{result}</strong>
                  <span>{ingredientNames(combination.ingredients, affinityNames)}</span>
                  <span className="mana-unlock-state">{stateLabel(unlock.state)}</span>
                  {unlock.requirements.length > 0 && (
                    <small>{formatRequirements(unlock.requirements)}</small>
                  )}
                  {matchedTechniques.length > 0 && (
                    <small>Técnicas: {unlock.techniqueNames.join(' · ')}</small>
                  )}
                  {combination.sourceStatus === 'conflicting' && (
                    <small>Fonte canônica: resultados conflitantes, mantidos como variantes.</small>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">Nenhuma combinação registrada.</p>
        )}
      </section>

      <section aria-labelledby="mana-evolutions-heading">
        <h3 id="mana-evolutions-heading">Evoluções despertas</h3>
        {definition.evolutions?.length ? (
          <ul className="mana-progress-list mana-technique-list">
            {definition.evolutions.map((evolution) => {
              const matchedTechniques = findEvolutionTechniques(evolution, techniques);
              const unlock = getUnlock(
                character,
                [evolution.affinity],
                matchedTechniques,
                availableTechniqueIds,
                affinityNames,
                requirementMultiplier,
              );
              return (
                <li
                  data-testid={`mana-evolution-${evolution.affinity}-${evolution.stage}-${evolution.result}`}
                  data-state={unlock.state}
                  key={`${evolution.affinity}-${evolution.stage}-${evolution.result}`}
                  aria-label={`${evolution.result}: ${stateLabel(unlock.state)}`}
                >
                  <strong>{evolution.result}</strong>
                  <span>
                    {affinityNames.get(evolution.affinity) ?? evolution.affinity} ·{' '}
                    {stageName(evolution.stage)}
                  </span>
                  <span className="mana-unlock-state">{stateLabel(unlock.state)}</span>
                  {unlock.requirements.length > 0 && (
                    <small>{formatRequirements(unlock.requirements)}</small>
                  )}
                  {matchedTechniques.length > 0 && (
                    <small>Automática em combate: {unlock.techniqueNames.join(' · ')}</small>
                  )}
                  {evolution.sourceStatus && evolution.sourceStatus !== 'documented' && (
                    <small>Origem: {evolution.sourceStatus}</small>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">Nenhuma evolução registrada.</p>
        )}
      </section>
    </section>
  );
}
