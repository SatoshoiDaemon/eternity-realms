import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import type { Character } from '../domain/types';
import { AuraEgoComposer } from './AuraEgoComposer';
import { appendAuraEgoEffect } from './aura-ego-effects';

const content = loadOfficialContent();
const statuses = [...content.effects.values()];

function auraCharacter(energy: Partial<Character['energy']> = {}): Character {
  return {
    ...createCharacter({
      id: 'ego-editor',
      name: 'Ego Hero',
      raceId: 'human',
      classId: 'wanderer',
    }),
    energy: { affinity: 'aura', reserves: {}, ...energy },
  };
}

describe('Aura Ego composer', () => {
  it('creates an initial configured status effect when one exists', () => {
    expect(
      appendAuraEgoEffect(
        [],
        statuses.find(({ id }) => id === 'core:poison'),
      ),
    ).toEqual([{ id: 'core:poison', category: 'dot', potency: 1, counter: 1 }]);
    expect(appendAuraEgoEffect([], undefined)).toEqual([]);
  });

  it('adds, searches, edits, removes, and saves composed effects with the selected style', () => {
    const onSave = vi.fn();
    render(
      <AuraEgoComposer character={auraCharacter()} statusDefinitions={statuses} onSave={onSave} />,
    );

    fireEvent.change(screen.getByLabelText('Nome do Ego'), {
      target: { value: 'Laço da Aurora' },
    });
    fireEvent.change(screen.getByLabelText('Manifestação do Ego'), {
      target: { value: 'Fios prendem a intenção hostil.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pacifista' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar efeito' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar efeito' }));

    const secondStatus = screen.getByLabelText('Status do Ego 2');
    fireEvent.click(secondStatus);
    expect(secondStatus).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(secondStatus);
    expect(secondStatus).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(secondStatus);
    fireEvent.change(screen.getByLabelText('Buscar status do Ego 2'), {
      target: { value: 'no-status-by-this-name' },
    });
    expect(screen.getByText('Nenhum status encontrado.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buscar status do Ego 2'), {
      target: { value: 'Veneno' },
    });
    fireEvent.click(screen.getByRole('option', { name: 'Veneno' }));
    fireEvent.change(screen.getByLabelText('Potência do status 2'), {
      target: { value: '4' },
    });
    fireEvent.change(screen.getByLabelText('Duração do status 2'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remover status do Ego 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Ego' }));

    expect(onSave).toHaveBeenCalledWith({
      style: 'pacifist',
      name: 'Laço da Aurora',
      description: 'Fios prendem a intenção hostil.',
      effects: [{ id: 'core:poison', category: 'dot', potency: 4, counter: 6 }],
    });
  });

  it('shows an unknown saved status by id and handles an empty status registry', () => {
    const savedCharacter = auraCharacter({
      auraEgo: {
        name: 'Vontade',
        description: '',
        effects: [{ id: 'mod:missing-status', category: 'control', potency: 1, counter: 1 }],
      },
    });
    const onSave = vi.fn();
    const { rerender } = render(
      <AuraEgoComposer character={savedCharacter} statusDefinitions={statuses} onSave={onSave} />,
    );
    expect(screen.getByLabelText('Status do Ego 1')).toHaveTextContent('mod:missing-status');

    fireEvent.click(screen.getByLabelText('Status do Ego 1'));
    fireEvent.change(screen.getByLabelText('Buscar status do Ego 1'), {
      target: { value: 'not-a-status' },
    });
    expect(screen.getByText('Nenhum status encontrado.')).toBeInTheDocument();

    const invalidStatusRecord = {
      ...statuses.find(({ id }) => id === 'core:poison')!,
      payload: { system: 'status-effect' },
    };
    rerender(
      <AuraEgoComposer
        character={auraCharacter()}
        statusDefinitions={[invalidStatusRecord]}
        onSave={onSave}
      />,
    );
    expect(screen.getByRole('button', { name: 'Adicionar efeito' })).toBeDisabled();
    expect(appendAuraEgoEffect([], undefined)).toEqual([]);
  });
});
