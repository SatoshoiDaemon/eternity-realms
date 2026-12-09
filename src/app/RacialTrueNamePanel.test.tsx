import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import { RacialTrueNamePanel } from './RacialTrueNamePanel';

const content = loadOfficialContent();
const kitsune = content.races.get('kitsune')!;
const makeCharacter = (raceId = 'kitsune', extensions: Record<string, unknown> = {}) => ({
  ...createCharacter({ id: 'true-name-panel', name: 'Tsukiko', raceId, classId: 'wanderer' }),
  extensions,
});

describe('racial true-name controls', () => {
  it('saves a Kitsune identity and registers a known name for automatic combat use', () => {
    const onSave = vi.fn();
    render(<RacialTrueNamePanel character={makeCharacter()} race={kitsune} onSave={onSave} />);
    expect(
      screen.getByText(/Registre os nomes que descobrir durante a exploração/),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Seu nome verdadeiro' }), {
      target: { value: ' Tsukiko ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nome verdadeiro' }));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ extensions: { kitsuneTrueName: 'Tsukiko' } }),
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Nome verdadeiro conhecido' }), {
      target: { value: ' Sora ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar nome conhecido' }));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ extensions: { knownTrueNames: ['Sora'] } }),
    );
  });

  it('prevents duplicate knowledge and lets the player remove a known name', () => {
    const onSave = vi.fn();
    render(
      <RacialTrueNamePanel
        character={makeCharacter('human', { knownTrueNames: ['Sora'] })}
        onSave={onSave}
      />,
    );

    expect(screen.queryByRole('textbox', { name: 'Seu nome verdadeiro' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome verdadeiro conhecido' }), {
      target: { value: ' sora ' },
    });
    expect(screen.getByRole('button', { name: 'Registrar nome conhecido' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remover Sora' }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ extensions: {} }));
  });

  it('clears the saved identity and resets its editor when the name is removed', () => {
    const onSave = vi.fn();
    render(
      <RacialTrueNamePanel
        character={makeCharacter('kitsune', { kitsuneTrueName: 'Tsukiko' })}
        race={kitsune}
        onSave={onSave}
      />,
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Seu nome verdadeiro' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nome verdadeiro' }));

    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ extensions: {} }));
    expect(screen.getByRole('textbox', { name: 'Seu nome verdadeiro' })).toHaveValue('');
  });

  it('lets other races record a known name without exposing a true-name identity field', () => {
    const onSave = vi.fn();
    render(
      <RacialTrueNamePanel
        character={makeCharacter('human')}
        race={content.races.get('human')}
        onSave={onSave}
      />,
    );
    expect(screen.queryByText('Nenhum nome verdadeiro conhecido.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome verdadeiro conhecido' }), {
      target: { value: 'Lua Azul' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar nome conhecido' }));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ extensions: { knownTrueNames: ['Lua Azul'] } }),
    );
  });
});
