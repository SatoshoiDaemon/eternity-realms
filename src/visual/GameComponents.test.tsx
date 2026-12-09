import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  GameButton,
  GameDialog,
  GameGlyph,
  GamePanel,
  GameProgress,
  GameSwitch,
} from './GameComponents';

describe('reusable Tactical Codex components', () => {
  it('exposes button variants, panel semantics, icon labels and bounded progress', () => {
    render(
      <>
        <GameButton variant="primary">Confirmar</GameButton>
        <GameButton variant="danger">Descartar</GameButton>
        <GamePanel aria-label="Painel do códice">
          <p>Conhecimento</p>
        </GamePanel>
        <GameGlyph title="Espada de fronteira" src="data:image/svg+xml,%3Csvg/%3E" size="large" />
        <GameProgress label="Carga acima do limite" value={135} />
        <GameProgress label="Sem capacidade" value={20} max={0} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Confirmar' })).toHaveClass('game-button-primary');
    expect(screen.getByRole('button', { name: 'Descartar' })).toHaveClass('game-button-danger');
    expect(screen.getByRole('region', { name: 'Painel do códice' })).toHaveTextContent(
      'Conhecimento',
    );
    expect(screen.getByRole('img', { name: 'Espada de fronteira' })).toHaveClass(
      'game-glyph-large',
    );
    expect(screen.getByRole('progressbar', { name: 'Carga acima do limite' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    expect(screen.getByRole('progressbar', { name: 'Sem capacidade' })).toHaveAttribute(
      'aria-valuenow',
      '0',
    );
  });

  it('toggles a labeled game switch and closes a dialog by button, Escape or backdrop', () => {
    const onToggle = vi.fn();
    const onClose = vi.fn();
    const view = render(
      <>
        <GameSwitch label="Escudo de folhas" checked onToggle={onToggle} />
        <GameDialog open title="Registro da expedição" onClose={onClose}>
          <p>Mapa revelado</p>
        </GameDialog>
      </>,
    );
    expect(screen.getByRole('switch', { name: 'Escudo de folhas' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Escudo de folhas' }));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: 'Registro da expedição' })).toHaveTextContent(
      'Mapa revelado',
    );
    expect(screen.getByRole('button', { name: 'Fechar diálogo' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();

    const scrim = document.querySelector('.game-dialog-scrim')!;
    fireEvent.mouseDown(scrim.firstElementChild!);
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.mouseDown(scrim);
    expect(onClose).toHaveBeenCalledTimes(2);
    view.rerender(
      <GameDialog open={false} title="Registro da expedição" onClose={onClose}>
        Fechado
      </GameDialog>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens a dialog safely when the document has no focused element to restore', () => {
    const original = Object.getOwnPropertyDescriptor(document, 'activeElement');
    Object.defineProperty(document, 'activeElement', { configurable: true, value: null });
    try {
      const view = render(
        <GameDialog open title="Mapa sem foco anterior" onClose={vi.fn()}>
          Mapa
        </GameDialog>,
      );
      expect(screen.getByRole('dialog', { name: 'Mapa sem foco anterior' })).toBeInTheDocument();
      view.unmount();
    } finally {
      if (original) Object.defineProperty(document, 'activeElement', original);
      else Reflect.deleteProperty(document, 'activeElement');
    }
  });
});
