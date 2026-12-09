import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultDeviceSettings, type DeviceSettings } from '../app/device-settings';
import { loadOfficialContent } from '../content/registry';
import type { AudioCueDefinition, VisualAssetDefinition } from '../content/visual-schema';
import { Atelier } from './Atelier';
import { resolveFamilyAsset } from './asset-library';
import { getServerPaletteMode } from './palette-mode';

const audio = vi.hoisted(() => ({
  configure: vi.fn(),
  preview: vi.fn(async () => true),
  startMusic: vi.fn(async () => true),
  stopMusic: vi.fn(),
}));

vi.mock('animejs', () => ({ animate: vi.fn(() => ({ revert: vi.fn() })) }));
vi.mock('./audio-engine', () => ({ proceduralAudio: audio }));
vi.mock('./SceneViewport', () => ({
  SceneViewport: ({
    scene,
    palette,
    onMetrics,
  }: {
    scene: { seed: string; biome: string; timeOfDay: string };
    palette: { canvas: string };
    onMetrics?: (metrics: {
      backend: 'pixi-webgl';
      fps: number;
      frameTimeMs: number;
      particleCount: number;
      generationTimeMs: number;
    }) => void;
  }) => (
    <>
      <output data-testid="generated-scene" data-canvas={palette.canvas}>
        {scene.seed} · {scene.biome} · {scene.timeOfDay}
      </output>
      <button
        type="button"
        onClick={() =>
          onMetrics?.({
            backend: 'pixi-webgl',
            fps: 59,
            frameTimeMs: 17,
            particleCount: 6,
            generationTimeMs: 1.2,
          })
        }
      >
        Reportar renderer
      </button>
    </>
  ),
}));

function renderAtelier(
  options: {
    theme?: DeviceSettings['theme'];
    motion?: DeviceSettings['motion'];
    visuals?: VisualAssetDefinition[];
    audioCues?: AudioCueDefinition[];
  } = {},
) {
  let settings = {
    ...defaultDeviceSettings,
    theme: options.theme ?? 'dark',
    motion: options.motion ?? 'full',
  };
  const ui = () => (
    <Atelier
      settings={settings}
      updateSettings={(update) => {
        settings = update(settings);
        view.rerender(ui());
      }}
      visuals={options.visuals}
      audioCues={options.audioCues}
    />
  );
  const view = render(ui());
  return { ...view, getSettings: () => settings };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('player-facing audiovisual Atelier', () => {
  it('uses the midnight palette for server rendered snapshots', () => {
    expect(getServerPaletteMode()).toBe('dark');
  });

  it('provides a geometric crest fallback for an empty mod asset family', () => {
    expect(resolveFamilyAsset('mod:heraldry', [])).toMatchObject({
      id: 'family:mod:heraldry',
      family: 'mod:heraldry',
      motif: 'crest',
      paletteRole: 'gold',
    });
  });

  it('follows the system palette and keeps tab changes still when reduced motion is selected', () => {
    const add = vi.fn();
    const remove = vi.fn();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: add, removeEventListener: remove })),
    );
    const view = renderAtelier({ theme: 'system', motion: 'reduced' });
    expect(screen.getByTestId('generated-scene')).toHaveAttribute('data-canvas', '#F2DFB3');
    expect(add).toHaveBeenCalledWith('change', expect.any(Function));
    fireEvent.click(screen.getByRole('tab', { name: 'Biblioteca de formas' }));
    view.unmount();
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('uses the dark system fallback when media preference APIs are unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    renderAtelier({ theme: 'system' });
    expect(screen.getByTestId('generated-scene')).toHaveAttribute('data-canvas', '#242B26');
  });

  it('uses the active catalog passed by the application for visuals and sound cues', () => {
    const content = loadOfficialContent();
    const visuals = [...content.visuals.values()];
    const audioCues = [...content.audioCues.values()];
    renderAtelier({ visuals, audioCues });

    expect(screen.getByTestId('generated-scene')).toHaveTextContent(
      'frontier-2026 · frontier · daylight',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Partitura procedural' }));
    expect(screen.getByText(new RegExp(`^${audioCues.length} motivos ativos`))).toBeInTheDocument();
  });

  it('explores seeded regions, lighting and advanced generator details', () => {
    renderAtelier({ theme: 'light' });
    const scene = screen.getByTestId('generated-scene');
    expect(scene).toHaveAttribute('data-canvas', '#F2DFB3');
    expect(scene).toHaveTextContent('frontier-2026 · frontier · daylight');

    fireEvent.click(screen.getByRole('combobox', { name: /Região/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Bosque ancestral' }));
    fireEvent.click(screen.getByRole('combobox', { name: /Hora do mundo/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Noite estrelada' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Semente do mundo' }), {
      target: { value: 'oak-keep-31' },
    });
    fireEvent.blur(screen.getByRole('textbox', { name: 'Semente do mundo' }));
    expect(scene).toHaveTextContent('oak-keep-31 · elderglen · night');

    const seed = screen.getByRole('textbox', { name: 'Semente do mundo' }) as HTMLInputElement;
    vi.stubGlobal('crypto', undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Nova' }));
    expect(seed.value).not.toBe('oak-keep-31');
    expect(seed.value).toMatch(/^frontier-/);
    vi.stubGlobal('crypto', {});
    fireEvent.click(screen.getByRole('button', { name: 'Nova' }));
    const getRandomValues = vi.fn((value: Uint16Array) => {
      value.set([0x123, 0x456]);
      return value;
    });
    vi.stubGlobal('crypto', { getRandomValues });
    fireEvent.click(screen.getByRole('button', { name: 'Nova' }));
    expect(seed.value).toBe('frontier-123456');
    fireEvent.click(screen.getByRole('button', { name: 'Pausar efeitos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retomar efeitos' }));
    fireEvent.click(screen.getByText('Informações avançadas do diorama'));
    const inspector = screen.getByText('Informações avançadas do diorama').parentElement!;
    expect(within(inspector).getByText('golden-frontier.1.0.0')).toBeInTheDocument();
    expect(within(inspector).getByText(/384 × 640 · elderglen · night/)).toBeInTheDocument();
    expect(within(inspector).getByText(/Canvas 2D/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reportar renderer' }));
    expect(within(inspector).getByText(/PixiJS · WebGL/)).toBeInTheDocument();
  });

  it('keeps the last valid diorama while an edited seed is temporarily empty', () => {
    renderAtelier({ theme: 'light' });
    const scene = screen.getByTestId('generated-scene');
    const seed = screen.getByRole('textbox', { name: 'Semente do mundo' });

    fireEvent.change(seed, { target: { value: '' } });
    fireEvent.blur(seed);
    expect(seed).toHaveAttribute('aria-invalid', 'true');
    expect(
      screen.getByText('A semente não pode ficar vazia. O diorama mantém a última semente válida.'),
    ).toBeInTheDocument();
    expect(scene).toHaveTextContent('frontier-2026 · frontier · daylight');

    fireEvent.change(seed, { target: { value: '  oak-keep-31  ' } });
    fireEvent.blur(seed);
    expect(seed).toHaveAttribute('aria-invalid', 'false');
    expect(seed).toHaveValue('oak-keep-31');
    expect(scene).toHaveTextContent('oak-keep-31 · frontier · daylight');
  });

  it('shows mod assets in the shared library and lets players inspect the game components', () => {
    const official = loadOfficialContent();
    const asset: VisualAssetDefinition = {
      ...[...official.visuals.values()][0]!,
      id: 'mod:heraldic-sigil',
      name: 'Selo dos exploradores',
      family: 'mod:heraldry',
      motif: 'crest',
      paletteRole: 'unregistered-role',
    };
    const banner: VisualAssetDefinition = {
      ...asset,
      id: 'mod:banner',
      name: 'Estandarte dourado',
      paletteRole: 'gold',
    };
    renderAtelier({ visuals: [asset, banner] });
    fireEvent.click(screen.getByRole('tab', { name: 'Biblioteca de formas' }));
    expect(screen.getByText('Nenhum asset desta família está ativo.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Mod Heraldry' }));
    expect(screen.getByText('Selo dos exploradores')).toBeInTheDocument();
    expect(screen.getByText('Estandarte dourado')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Receita e origem dos assets'));
    expect(
      screen.getByText(
        'Catálogo ativo: 2 sprites · 1 famílias · versão do gerador golden-frontier.1.0.0',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Abrir a mesa de componentes' }));
    const dialog = screen.getByRole('dialog', { name: 'Mesa de componentes' });
    const switchButton = within(dialog).getByRole('switch', { name: 'Barreira rúnica ativa' });
    expect(switchButton).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(switchButton);
    expect(switchButton).toHaveAttribute('aria-checked', 'false');
    expect(within(dialog).getByRole('progressbar', { name: 'Maestria de trilha' })).toHaveAttribute(
      'aria-valuenow',
      '68',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Forjar vínculo' }));
    expect(switchButton).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar diálogo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('plays extensible generated music and effects while honoring independent audio controls', () => {
    const official = loadOfficialContent();
    const cues = [...official.audioCues.values()].slice(0, 2);
    cues[0] = { ...cues[0]!, id: 'mod:forest-score', name: 'Canção da floresta', kind: 'music' };
    cues[1] = { ...cues[1]!, id: 'mod:stone-strike', name: 'Impacto da pedra', kind: 'combat' };
    cues.push(
      { ...cues[0]!, id: 'mod:ambient', name: 'Vento distante', kind: 'environment' },
      { ...cues[0]!, id: 'mod:reward', name: 'Relíquia descoberta', kind: 'reward' },
      { ...cues[0]!, id: 'mod:interact', name: 'Selo aberto', kind: 'interaction' },
    );
    const view = renderAtelier({ audioCues: cues });
    fireEvent.click(screen.getByRole('tab', { name: 'Partitura procedural' }));
    expect(screen.getByText(/5 motivos ativos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tocar' }));
    expect(audio.startMusic).toHaveBeenCalledWith(cues[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Ouvir' })[0]!);
    expect(audio.preview).toHaveBeenCalledWith(cues[1]);
    expect(screen.getByText('Vento distante')).toBeInTheDocument();
    expect(screen.getByText('Relíquia descoberta')).toBeInTheDocument();
    expect(screen.getByText('Selo aberto')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Música' }));
    expect(view.getSettings().musicEnabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Tocar' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Efeitos' }));
    expect(view.getSettings().effectsEnabled).toBe(false);
    expect(
      screen
        .getAllByRole('button', { name: 'Ouvir' })
        .every((button) => button.hasAttribute('disabled')),
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Silenciar trilha' }));
    expect(audio.stopMusic).toHaveBeenCalledOnce();
  });

  it('shows an empty sound library when a mod pack defines no cues', () => {
    renderAtelier({ audioCues: [] });
    fireEvent.click(screen.getByRole('tab', { name: 'Partitura procedural' }));
    fireEvent.click(screen.getByText('Parâmetros do sintetizador'));
    expect(screen.getByText(/0 motivos ativos/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tocar' })).not.toBeInTheDocument();
  });
});
