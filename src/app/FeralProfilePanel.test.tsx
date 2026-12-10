import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createCharacter } from '../domain/model';
import { FeralProfilePanel } from './FeralProfilePanel';

describe('FeralProfilePanel', () => {
  it('lets the player author the animal, combat move, and required social instinct', () => {
    const character = createCharacter({
      id: 'feral-panel',
      name: 'Feral',
      raceId: 'feral',
      classId: 'wanderer',
    });
    character.extensions.controlledEntities = [
      {
        id: 'companion:valente',
        name: 'Valente',
        speciesId: 'wolf',
        tags: [],
        side: 'party',
        attributes: {},
        hp: { current: 50, maximum: 50 },
        tenacity: { current: 0, maximum: 0 },
        energy: {},
        equipment: [],
        actions: [],
        effects: [],
        policy: { id: 'base:default', rules: [] },
        actionPriority: [],
        mitigation: { physical: 0, magical: 0 },
        position: { x: 0, y: 0 },
        state: 'ready',
        nextEventAt: 0,
      },
    ];
    const onSave = vi.fn();
    render(<FeralProfilePanel character={character} onSave={onSave} />);

    fireEvent.change(screen.getByLabelText('Espécie animal'), {
      target: { value: 'Lobo cinzento' },
    });
    fireEvent.change(screen.getByLabelText('Alteração corporal e sentidos'), {
      target: { value: 'Mandíbula e audição aguçadas' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Destreza' }));
    fireEvent.change(screen.getByLabelText('Modificador corporal configurado'), {
      target: { value: '6' },
    });
    fireEvent.change(screen.getByLabelText('Nome da habilidade automática'), {
      target: { value: 'Mordida de caça' },
    });
    fireEvent.change(screen.getByLabelText('Como a habilidade funciona'), {
      target: { value: 'Um golpe rápido e preciso.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ataque: Precisão' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hábito Solitário' }));
    fireEvent.change(
      screen.getByLabelText('Outros IDs dos companheiros íntimos, separados por vírgula'),
      { target: { value: 'player:amigo' } },
    );
    const companion = screen.getByRole('button', { name: /Valente/ });
    fireEvent.click(companion);
    fireEvent.click(companion);
    fireEvent.click(companion);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Lado Animal' }));

    expect(onSave).toHaveBeenCalledWith({
      animal: 'Lobo cinzento',
      bodyDescription: 'Mandíbula e audição aguçadas',
      bodyAttribute: 'dexterity',
      bodyBonus: 6,
      abilityName: 'Mordida de caça',
      abilityDescription: 'Um golpe rápido e preciso.',
      attackAttribute: 'precision',
      socialMode: 'solitary_habit',
      intimateCompanionIds: ['player:amigo', 'companion:valente'],
    });
    expect(screen.getByText(/mais de um companheiro vivo/)).toBeInTheDocument();
  });

  it('shows the saved animal, attribute, move, and behavior summary', () => {
    const character = {
      ...createCharacter({
        id: 'feral-panel-saved',
        name: 'Feral',
        raceId: 'feral',
        classId: 'wanderer',
      }),
      feralProfile: {
        animal: 'Urso',
        bodyDescription: 'Ombros largos',
        bodyAttribute: 'strength' as const,
        bodyBonus: -12,
        abilityName: 'Pancada',
        abilityDescription: 'Um golpe pesado.',
        attackAttribute: 'strength' as const,
        socialMode: 'pack_need' as const,
        intimateCompanionIds: [],
      },
    };

    render(<FeralProfilePanel character={character} onSave={vi.fn()} />);

    expect(screen.getByText(/Urso/)).toBeInTheDocument();
    expect(screen.getByText(/Modificador configurado: -12 strength/)).toBeInTheDocument();
    expect(screen.getByText(/Pancada/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Necessidade de Bando' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
