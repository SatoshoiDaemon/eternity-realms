import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import type { Character } from '../domain/types';
import { ManaProgression } from './ManaProgression';

const content = loadOfficialContent();
const mana = content.energies.get('energy:mana')!;

function manaCharacter(affinities: string[] = [], mastery: Record<string, number> = {}): Character {
  const base = createCharacter({
    id: 'mana-progress',
    name: 'Mana Hero',
    raceId: 'human',
    classId: 'wanderer',
  });
  return {
    ...base,
    energy: { affinity: 'mana', affinities, mastery, reserves: {} },
  };
}

describe('Mana progression interface', () => {
  it('lists all basic affinities, documented combinations, and evolutions', () => {
    render(
      <ManaProgression character={manaCharacter([], { 'mana:fire': -12 })} definition={mana} />,
    );

    expect(screen.getAllByTestId('mana-affinity')).toHaveLength(7);
    expect(document.querySelectorAll('[data-testid^="mana-combination-"]')).toHaveLength(18);
    expect(document.querySelectorAll('[data-testid^="mana-evolution-"]')).toHaveLength(21);
    expect(screen.getByText('Raio de luz / Relâmpago')).toBeInTheDocument();
    expect(screen.getByText('Plasma')).toBeInTheDocument();
    expect(
      within(screen.getAllByTestId('mana-affinity')[0]!).getByText('Maestria atual: 0'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Técnica não registrada')).not.toBeInTheDocument();
  });

  it('shows technique unlocks from selected affinities and mastery and lists requirements', () => {
    render(
      <ManaProgression
        character={manaCharacter(['fire', 'air'], { 'mana:fire': 100, 'mana:air': 100 })}
        definition={mana}
      />,
    );

    const combustion = screen.getByTestId('mana-combination-fire-air-combustion');
    expect(within(combustion).getByText('Desbloqueada')).toBeInTheDocument();
    expect(within(combustion).getByText(/Fogo 100 \(atual 100\)/)).toBeInTheDocument();
    expect(within(combustion).getByText(/Ar\/Vento 100 \(atual 100\)/)).toBeInTheDocument();
    const plasma = screen.getByTestId('mana-evolution-fire-awakened-Plasma');
    expect(within(plasma).getByText('Em progresso')).toBeInTheDocument();
    expect(within(plasma).getByText('Fogo 300 (atual 100)')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('mana-combination-light-fire-ray')).getByText(
        'Afinidades pendentes',
      ),
    ).toBeInTheDocument();
  });

  it('shows conflicting combinations as alternative executable techniques', () => {
    render(
      <ManaProgression
        character={manaCharacter(['light', 'fire'], { 'mana:light': 100, 'mana:fire': 100 })}
        definition={mana}
      />,
    );

    const ray = screen.getByTestId('mana-combination-light-fire-ray');
    expect(within(ray).getByText('Desbloqueada')).toBeInTheDocument();
    expect(ray).toHaveTextContent('Raio de luz · Relâmpago');
    expect(within(ray).getByText(/resultados conflitantes/i)).toBeInTheDocument();
  });

  it('explains when a content pack has no combination or evolution declarations', () => {
    render(
      <ManaProgression
        character={manaCharacter()}
        definition={{
          ...mana,
          affinities: undefined,
          combinations: [],
          evolutions: [],
          techniques: undefined,
        }}
      />,
    );

    expect(screen.getByText('Nenhuma combinação registrada.')).toBeInTheDocument();
    expect(screen.getByText('Nenhuma evolução registrada.')).toBeInTheDocument();
  });

  it('marks declared content without an executable technique and preserves alternate source notes', () => {
    const incompleteDefinition = {
      ...mana,
      affinities: [
        { id: 'fire', name: 'Fogo', element: 'fire', sourceStatus: 'documented' as const },
      ],
      combinations: [
        {
          ...mana.combinations![0]!,
          id: 'mod:future-combination',
          ingredients: ['fire', 'void'],
          stage: undefined,
          result: undefined,
          candidates: undefined,
        },
      ],
      evolutions: [
        {
          ...mana.evolutions![0]!,
          affinity: 'void',
          stage: 'advanced' as const,
          result: 'Prisma',
          sourceStatus: 'adapted' as const,
        },
      ],
      techniques: [
        {
          ...mana.techniques![0]!,
          id: 'mod:future-technique',
          stage: 'intermediate' as const,
          requiredAffinities: ['fire', 'void'],
          requiredMastery: undefined,
          action: {
            ...mana.techniques![0]!.action,
            id: 'mod:future-technique',
            name: 'Prisma',
          },
        },
        {
          ...mana.techniques![0]!,
          id: 'mod:future-technique-with-unprefixed-requirement',
          stage: 'intermediate' as const,
          requiredAffinities: ['fire', 'void'],
          requiredMastery: { void: 1 },
          action: {
            ...mana.techniques![0]!.action,
            id: 'mod:future-technique-with-unprefixed-requirement',
            name: 'Opala',
          },
        },
      ],
    };
    const characterWithoutAffinitySelection = manaCharacter();
    delete characterWithoutAffinitySelection.energy.affinities;
    render(
      <ManaProgression
        character={characterWithoutAffinitySelection}
        definition={incompleteDefinition}
      />,
    );

    expect(
      within(screen.getByTestId('mana-affinity')).getByText('Não selecionada'),
    ).toBeInTheDocument();
    const combo = screen.getByTestId('mana-combination-mod:future-combination');
    expect(within(combo).getByText('mod:future-combination')).toBeInTheDocument();
    expect(within(combo).getByText('Fogo + void')).toBeInTheDocument();
    expect(within(combo).getByText('Afinidades pendentes')).toBeInTheDocument();
    expect(within(combo).getByText('void 1 (atual 0)')).toBeInTheDocument();
    expect(within(combo).getByText('Técnicas: Prisma · Opala')).toBeInTheDocument();
    const evolution = screen.getByTestId('mana-evolution-void-advanced-Prisma');
    expect(within(evolution).getByText('Técnica não registrada')).toBeInTheDocument();
    expect(within(evolution).getByText('Origem: adapted')).toBeInTheDocument();
  });

  it('uses the active Prodigy requirement multiplier for its displayed unlock thresholds', () => {
    const character = manaCharacter(['fire', 'air'], {
      'mana:fire': 50,
      'mana:air': 50,
    });
    character.level = 20;
    character.prodigy = { archetype: 'intellectual', unlockedAtLevel: 20 };
    render(<ManaProgression character={character} definition={mana} systems={content.systems} />);

    const combustion = screen.getByTestId('mana-combination-fire-air-combustion');
    expect(within(combustion).getByText('Desbloqueada')).toBeInTheDocument();
    expect(combustion).toHaveTextContent('Ar/Vento 50 (atual 50)');
    expect(combustion).toHaveTextContent('Fogo 50 (atual 50)');
  });

  it('handles a missing Mana definition', () => {
    render(<ManaProgression character={manaCharacter()} definition={undefined} />);
    expect(screen.getByRole('status')).toHaveTextContent('Progressão de Mana indisponível.');
  });
});
