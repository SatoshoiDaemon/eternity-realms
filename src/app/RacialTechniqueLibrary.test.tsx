import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import type { Character } from '../domain/types';
import { RacialTechniqueLibrary } from './RacialTechniqueLibrary';

const content = loadOfficialContent();
const mana = content.energies.get('energy:mana')!;
const dragon = content.races.get('dragon')!;
const now = Date.UTC(2026, 11, 7, 12);

function dragonCharacter(overrides: Partial<Character> = {}): Character {
  const base = createCharacter({
    id: 'library-ui',
    name: 'Library User',
    raceId: 'dragon',
    classId: 'wanderer',
  });
  return {
    ...base,
    ...overrides,
    racialElement: 'fire',
    energy: {
      ...base.energy,
      affinity: 'mana',
      affinities: ['fire'],
      reserves: { mana: 10_000 },
      ...(overrides.energy ?? {}),
    },
  };
}

describe('racial technique library interface', () => {
  it('shows eligible spells by name and delegates learning without a native selector', () => {
    const onLearn = vi.fn();
    render(
      <RacialTechniqueLibrary
        character={dragonCharacter()}
        race={dragon}
        definition={mana}
        systems={content.systems}
        now={now}
        onLearn={onLearn}
      />,
    );

    expect(
      screen.getByText('Uso semanal: 0/1 · Semana de 2026-12-07 · Elemento: fire'),
    ).toBeVisible();
    fireEvent.click(screen.getByText(/Feitiços que podem ser aprendidos/));
    fireEvent.click(screen.getByRole('button', { name: 'Aprender Magma' }));
    expect(onLearn).toHaveBeenCalledWith('mana:fire-advanced-magma');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('explains each inactive requirement and the energy registry fallback', () => {
    const base = dragonCharacter();
    const scenarios: Array<
      [Character, typeof dragon | undefined, typeof mana | undefined, string]
    > = [
      [base, undefined, mana, 'Selecione uma raça'],
      [{ ...base, raceId: 'human' }, dragon, mana, 'pertence a outra raça'],
      [
        { ...base, energy: { ...base.energy, affinity: 'aura' } },
        dragon,
        mana,
        'Requer o caminho energético mana.',
      ],
      [base, dragon, undefined, 'registro do caminho energético não está disponível'],
      [{ ...base, racialElement: undefined }, dragon, mana, 'Selecione um elemento racial'],
      [
        { ...base, energy: { ...base.energy, affinities: [] } },
        dragon,
        mana,
        'precisa estar entre as afinidades',
      ],
    ];

    for (const [character, race, definition, expected] of scenarios.slice(1)) {
      const { unmount } = render(
        <RacialTechniqueLibrary
          character={character}
          race={race}
          definition={definition}
          now={now}
          onLearn={vi.fn()}
        />,
      );
      expect(screen.getByRole('status')).toHaveTextContent(expected);
      unmount();
    }
    const { container } = render(
      <RacialTechniqueLibrary
        character={base}
        race={undefined}
        definition={mana}
        now={now}
        onLearn={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows weekly exhaustion and the empty-candidate state', () => {
    const used = dragonCharacter({
      extensions: {
        ...dragonCharacter().extensions,
        racialTechniqueLibraryUses: {
          'race:dragon:draconic-library': { weekStart: '2026-12-07', used: 1 },
        },
      },
    });
    const exhausted = render(
      <RacialTechniqueLibrary
        character={used}
        race={dragon}
        definition={mana}
        now={now}
        onLearn={vi.fn()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Limite semanal atingido');
    exhausted.unmount();

    render(
      <RacialTechniqueLibrary
        character={dragonCharacter()}
        race={dragon}
        definition={{ ...mana, techniques: [] }}
        now={now}
        onLearn={vi.fn()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Nenhum feitiço novo');
  });

  it('lists learned techniques as durable benefits', () => {
    render(
      <RacialTechniqueLibrary
        character={dragonCharacter({
          extensions: {
            ...dragonCharacter().extensions,
            learnedEnergyTechniqueIds: ['mana:fire-advanced-magma', 'mod:removed-spell'],
          },
        })}
        race={dragon}
        definition={mana}
        now={now}
        onLearn={vi.fn()}
      />,
    );
    expect(screen.getByText('Feitiços aprendidos por Biblioteca')).toBeInTheDocument();
    expect(screen.getByText('Magma')).toBeInTheDocument();
    expect(screen.getByText('Feitiço indisponível neste conteúdo')).toBeInTheDocument();
  });
});
