import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import { setRacialHeight } from '../domain/racial-height';
import { RacialHeightPanel } from './RacialHeightPanel';

const content = loadOfficialContent();
const giant = content.races.get('giant')!;
const dwarf = content.races.get('dwarf')!;

describe('RacialHeightPanel', () => {
  it('shows the height-scaled Jotun benefits and saves without an artificial maximum', () => {
    const character = createCharacter({
      id: 'giant-height-panel',
      name: 'Jotun',
      raceId: 'giant',
      classId: 'wanderer',
    });
    const onSave = vi.fn();
    render(<RacialHeightPanel character={character} race={giant} onSave={onSave} />);

    const heightInput = screen.getByLabelText('Altura do Gigante em metros');
    expect(screen.getByRole('list', { name: 'Efeitos raciais atuais' })).toBeInTheDocument();
    expect(heightInput).toHaveAttribute('min', '5');
    expect(heightInput).not.toHaveAttribute('max');
    expect(screen.getByText(/Aumento de Ataque:/).closest('li')).toHaveTextContent('Potência 1');
    expect(screen.getByText(/Proteção:/).closest('li')).toHaveTextContent('Potência 1');
    expect(screen.getByText(/Lentidão Virtual:/).closest('li')).toHaveTextContent('Potência 25');
    expect(screen.getByText(/5 pontos de Lentidão Virtual por metro/)).toBeInTheDocument();

    fireEvent.change(heightInput, { target: { value: '8' } });
    expect(screen.getByText(/Aumento de Ataque:/).closest('li')).toHaveTextContent('Potência 4');
    expect(screen.getByText(/Proteção:/).closest('li')).toHaveTextContent('Potência 2');
    expect(screen.getByText(/Lentidão Virtual:/).closest('li')).toHaveTextContent('Potência 40');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar altura' }));
    expect(onSave).toHaveBeenCalledWith(8);
  });

  it('reflects a saved height and never offers the panel for unsupported races', () => {
    const character = setRacialHeight(
      createCharacter({
        id: 'giant-height-panel-saved',
        name: 'Jotun',
        raceId: 'giant',
        classId: 'wanderer',
      }),
      giant,
      10,
    );
    const human = content.races.get('human')!;
    const { rerender } = render(
      <RacialHeightPanel character={character} race={giant} onSave={vi.fn()} />,
    );
    expect(screen.getByLabelText('Altura do Gigante em metros')).toHaveValue(10);
    rerender(<RacialHeightPanel character={character} race={human} onSave={vi.fn()} />);
    expect(screen.queryByLabelText('Altura do Gigante em metros')).not.toBeInTheDocument();
  });

  it('rejects empty and below-minimum heights before saving', () => {
    const character = createCharacter({
      id: 'giant-height-panel-invalid',
      name: 'Jotun',
      raceId: 'giant',
      classId: 'wanderer',
    });
    const onSave = vi.fn();
    render(<RacialHeightPanel character={character} race={giant} onSave={onSave} />);
    const input = screen.getByLabelText('Altura do Gigante em metros');
    const form = screen.getByRole('button', { name: 'Salvar altura' }).closest('form')!;

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent('Informe uma altura válida.');

    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent('altura mínima');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the Dwarf height maximum, saves a valid height, and blocks heights above it', () => {
    const character = createCharacter({
      id: 'dwarf-height-panel',
      name: 'Borin',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    const onSave = vi.fn();
    render(<RacialHeightPanel character={character} race={dwarf} onSave={onSave} />);

    expect(screen.getByRole('heading', { name: 'Perfil de altura racial' })).toBeInTheDocument();
    expect(screen.getByText(/no máximo 1,40 m/)).toBeInTheDocument();
    const input = screen.getByLabelText('Altura do Anão em metros');
    expect(input).toHaveValue(1.3);
    expect(input).toHaveAttribute('max', '1.4');

    fireEvent.change(input, { target: { value: '1.35' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar altura' }));
    expect(onSave).toHaveBeenCalledWith(1.35);

    fireEvent.change(input, { target: { value: '1.5' } });
    fireEvent.submit(input.closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('altura máxima');
    expect(onSave).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.submit(input.closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('número positivo');
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
