import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadContentPacks, loadOfficialContent } from '../content/registry';
import type { ContentCatalog } from '../content/registry';
import type {
  EnergyDefinition,
  ItemDefinition,
  RaceDefinition,
  SystemDefinition,
} from '../content/schema';
import { createCharacter, createInitialGameState } from '../domain/model';
import type { GameState } from '../domain/types';
import { testCatalog, testPack } from '../test/fixtures';
import { DEVICE_SETTINGS_KEY, type StoragePort } from './device-settings';
import { createSaveFile } from '../persistence/save-format';
import { GameApp, Icon } from './GameApp';
import { persistProfile, PROFILE_STORE_KEY } from './profile-store';
import { createLocalBackup, LOCAL_BACKUPS_KEY } from './local-backups';
import { MOD_STORE_KEY } from './mod-store';
import { proceduralAudio } from '../visual/audio-engine';

const nativeMocks = vi.hoisted(() => ({
  native: false,
  configure: vi.fn(async () => undefined),
  setMetadata: vi.fn(async () => undefined),
  setSnapshot: vi.fn(async ({ payload }: { payload: string }) => {
    if (!payload) return;
  }),
  writeBackup: vi.fn(async () => ({ id: 'manual-1.json', createdAt: 1_000 })),
  listBackups: vi.fn(async () => ({
    backups: [{ id: 'manual-1.json', createdAt: 1_000, characterName: 'Aria', automatic: false }],
  })),
  readBackup: vi.fn(async () => ({ payload: '' })),
  cancelNotifications: vi.fn(async () => undefined),
  scheduleNotifications: vi.fn(
    async (request: {
      notifications: Array<{
        id: number;
        title: string;
        body: string;
        isExactNotification?: boolean;
        schedule: { at: Date };
      }>;
    }) => request.notifications.map(({ id }) => id),
  ),
  checkPermissions: vi.fn(async () => ({ display: 'denied' })),
  requestPermissions: vi.fn(async () => ({ display: 'granted' })),
  backButtonListener: null as ((event: { canGoBack: boolean }) => void) | null,
  deferBackListener: false,
  rejectBackListener: false,
  releaseBackListener: null as (() => void) | null,
  removeAppListener: vi.fn(async () => undefined),
  addAppListener: vi.fn(
    async (_event: string, listener: (event: { canGoBack: boolean }) => void) => {
      if (_event === 'backButton') {
        if (nativeMocks.rejectBackListener) throw new Error('Back button API unavailable.');
        if (nativeMocks.deferBackListener) {
          await new Promise<void>((resolve) => {
            nativeMocks.releaseBackListener = resolve;
          });
        }
        nativeMocks.backButtonListener = listener;
      }
      return { remove: nativeMocks.removeAppListener };
    },
  ),
  minimizeApp: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => ({ uri: 'content://save' })),
  share: vi.fn(async () => undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => nativeMocks.native },
  registerPlugin: () => ({
    configure: nativeMocks.configure,
    setMetadata: nativeMocks.setMetadata,
    setSnapshot: nativeMocks.setSnapshot,
    writeBackup: nativeMocks.writeBackup,
    listBackups: nativeMocks.listBackups,
    readBackup: nativeMocks.readBackup,
  }),
}));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    cancel: nativeMocks.cancelNotifications,
    schedule: nativeMocks.scheduleNotifications,
    checkPermissions: nativeMocks.checkPermissions,
    requestPermissions: nativeMocks.requestPermissions,
  },
}));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { writeFile: nativeMocks.writeFile },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: nativeMocks.share } }));
vi.mock('@capacitor/app', () => ({
  App: { addListener: nativeMocks.addAppListener, minimizeApp: nativeMocks.minimizeApp },
}));

class MemoryRepository {
  state: GameState | null;
  failNext = false;
  failNextError: unknown = new Error('Database unavailable.');
  returnNullNext = false;
  transactionCount = 0;
  loadCount = 0;

  constructor(initial: GameState | null = null) {
    this.state = initial;
  }

  async load() {
    this.loadCount += 1;
    return this.state;
  }

  async transact(reducer: (state: GameState | null) => GameState): Promise<GameState> {
    this.transactionCount += 1;
    if (this.failNext) {
      this.failNext = false;
      throw this.failNextError;
    }
    const current = this.returnNullNext ? null : this.state;
    this.returnNullNext = false;
    const next = reducer(current);
    this.state = { ...next, revision: (current?.revision ?? 0) + 1 };
    return this.state;
  }
}

class MemoryStorage implements StoragePort {
  values = new Map<string, string>([['eternity-realms:changelog-seen:v1', '0.1.0']]);
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

class MissingRemainingProfileStorage extends MemoryStorage {
  private readsUntilMissing = 0;

  override getItem(key: string) {
    if (key === PROFILE_STORE_KEY && this.readsUntilMissing > 0) {
      this.readsUntilMissing -= 1;
      if (this.readsUntilMissing === 0) return '[]';
    }
    return super.getItem(key);
  }

  override setItem(key: string, value: string) {
    const previousCount =
      key === PROFILE_STORE_KEY ? JSON.parse(super.getItem(key) ?? '[]').length : 0;
    super.setItem(key, value);
    if (key === PROFILE_STORE_KEY && previousCount > 1 && JSON.parse(value).length === 1)
      this.readsUntilMissing = 2;
  }
}

function gameWithCharacter(name = 'Aria') {
  const state = createInitialGameState();
  const character = createCharacter({
    id: `character-${name}`,
    name,
    raceId: 'human',
    classId: 'wanderer',
  });
  character.energy.reserves = { aura: 40, mana: 25, chi: 15 };
  state.character = character;
  return state;
}

async function mountApp(
  options: {
    state?: GameState | null;
    content?: ReturnType<typeof loadOfficialContent>;
    clock?: () => number;
    storage?: StoragePort;
    makeId?: () => string;
  } = {},
) {
  const repository = new MemoryRepository(options.state ?? null);
  const storage = options.storage ?? new MemoryStorage();
  const view = render(
    <GameApp
      repository={repository}
      content={options.content ?? loadOfficialContent()}
      clock={options.clock ?? (() => 1_000)}
      storage={storage}
      makeId={options.makeId ?? (() => 'generated-id')}
    />,
  );
  await screen.findByRole('heading', { name: 'Eternity Realms' });
  await waitFor(() => expect(repository.state).not.toBeNull());
  return { repository, storage, ...view };
}

function tab(name: string) {
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Navegação principal' })).getByRole('button', {
      name,
    }),
  );
}

async function openSettings(category?: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Abrir configurações' }));
  if (!category) return;
  const navigation = await screen.findByRole(
    'navigation',
    { name: 'Configurações' },
    { timeout: 5_000 },
  );
  fireEvent.click(within(navigation).getByRole('button', { name: category }));
}

async function createCharacterInUI(name = 'Aventureiro') {
  if (name !== 'Aventureiro') {
    fireEvent.change(screen.getByLabelText('Nome do personagem'), { target: { value: name } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
  await screen.findByRole('heading', { name });
}

function fileWithText(text: string, name: string) {
  const file = new File([text], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => text });
  return file;
}

afterEach(() => {
  vi.useRealTimers();
  nativeMocks.native = false;
  nativeMocks.backButtonListener = null;
  nativeMocks.deferBackListener = false;
  nativeMocks.rejectBackListener = false;
  nativeMocks.releaseBackListener = null;
  delete window.__ER_PERF__;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Eternity Realms navigation and play flow', () => {
  it('uses Android back to unwind game navigation and minimizes at the home root', async () => {
    nativeMocks.native = true;
    const storage = new MemoryStorage();
    storage.setItem('eternity-realms:changelog-seen:v1', '99.99.99');
    const app = await mountApp({ state: gameWithCharacter(), storage });
    await waitFor(() => expect(nativeMocks.backButtonListener).toBeTypeOf('function'));
    tab('Combate');
    await screen.findByRole('heading', { name: 'Combate e exploração' });
    fireEvent.click(await screen.findByRole('tab', { name: 'Arena' }));
    expect(screen.getByRole('tab', { name: 'Arena' })).toHaveAttribute('aria-selected', 'true');

    window.__ER_PERF__ = { enabled: true, events: [], counters: {} };
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(nativeMocks.minimizeApp).not.toHaveBeenCalled();
    expect(
      window.__ER_PERF__.events.find((event) => event.name === 'navigation.android-back')?.detail,
    ).toMatchObject({
      settingsOpen: false,
      showChangelog: false,
      tab: 'combat',
      combatView: 'arena',
    });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Expedições' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(
      within(screen.getByRole('navigation', { name: 'Navegação principal' })).getByRole('button', {
        name: 'Início',
      }),
    ).toHaveAttribute('aria-current', 'page');
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    await waitFor(() => expect(nativeMocks.minimizeApp).toHaveBeenCalledOnce());

    await openSettings('Novidades e atualizações');
    fireEvent.click(screen.getByRole('button', { name: 'Novidades' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Configurações' })).toBeInTheDocument();
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(screen.queryByRole('navigation', { name: 'Configurações' })).not.toBeInTheDocument();

    tab('Atividades');
    await screen.findByRole('heading', { name: 'Atividades e sessões' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver detalhes' })[0]!);
    await screen.findByRole('button', { name: 'Voltar às atividades' });
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(screen.getAllByRole('button', { name: 'Ver detalhes' })).not.toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Treinamentos' }));
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');

    tab('Personagem');
    await screen.findByRole('heading', { name: 'Aria' });
    fireEvent.click(screen.getByRole('tab', { name: 'Equipamentos' }));
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(screen.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    tab('Missões');
    await screen.findByRole('tab', { name: 'Diárias' });
    fireEvent.click(screen.getByRole('tab', { name: 'Diárias' }));
    act(() => nativeMocks.backButtonListener?.({ canGoBack: false }));
    expect(screen.getByRole('tab', { name: 'Principais' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    app.unmount();
  }, 15_000);

  it('restores the previous scroll position when returning to a game destination', async () => {
    await mountApp({ state: gameWithCharacter() });
    const content = document.querySelector<HTMLElement>('.game-content')!;
    const navigation = screen.getByRole('navigation', { name: 'Navegação principal' });
    content.scrollTop = 240;
    fireEvent.click(within(navigation).getByRole('button', { name: 'Atividades' }));
    expect(content.scrollTop).toBe(0);

    content.scrollTop = 96;
    fireEvent.click(within(navigation).getByRole('button', { name: 'Personagem' }));
    expect(content.scrollTop).toBe(0);

    content.scrollTop = 40;
    fireEvent.click(within(navigation).getByRole('button', { name: 'Início' }));
    expect(content.scrollTop).toBe(240);
  });

  it('prefetches combat panels after restoring an existing character', async () => {
    window.__ER_PERF__ = { enabled: true, events: [], counters: {} };
    await mountApp({ state: gameWithCharacter() });
    await waitFor(() =>
      expect(
        window.__ER_PERF__?.events.some(
          (event) => event.name === 'navigation.prefetch.phase-two.ready',
        ),
      ).toBe(true),
    );
  });

  it('keeps running if the Android back listener cannot be installed', async () => {
    nativeMocks.native = true;
    nativeMocks.rejectBackListener = true;
    const app = await mountApp({ state: gameWithCharacter() });
    await waitFor(() =>
      expect(nativeMocks.addAppListener.mock.calls.some(([event]) => event === 'backButton')).toBe(
        true,
      ),
    );
    expect(screen.getByRole('heading', { name: 'Eternity Realms' })).toBeInTheDocument();
    app.unmount();
  });

  it('removes an Android listener that resolves after the game has unmounted', async () => {
    nativeMocks.native = true;
    nativeMocks.deferBackListener = true;
    const view = render(
      <GameApp
        repository={new MemoryRepository(gameWithCharacter())}
        content={loadOfficialContent()}
        storage={new MemoryStorage()}
      />,
    );
    await waitFor(() => expect(nativeMocks.releaseBackListener).toBeTypeOf('function'));
    view.unmount();
    const removalsBeforeLateListener = nativeMocks.removeAppListener.mock.calls.length;
    nativeMocks.releaseBackListener?.();
    await waitFor(() =>
      expect(nativeMocks.removeAppListener).toHaveBeenCalledTimes(removalsBeforeLateListener + 1),
    );
  });

  it('uses the requested Golden Frontier glyph for system light and dark preferences', () => {
    const root = document.documentElement;
    const originalTheme = root.dataset.theme;
    root.dataset.theme = 'system';
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    const lightView = render(<Icon name="spark" />);
    const lightSvg = decodeURIComponent(
      document.querySelector<HTMLImageElement>('img.procedural-icon')!.src.split(',')[1]!,
    );
    expect(lightSvg).toContain('#326b42');
    lightView.unmount();

    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    render(<Icon name="spark" />);
    const darkSvg = decodeURIComponent(
      document.querySelector<HTMLImageElement>('img.procedural-icon')!.src.split(',')[1]!,
    );
    expect(darkSvg).toContain('#f2dfb3');
    expect(darkSvg).not.toBe(lightSvg);
    if (originalTheme === undefined) delete root.dataset.theme;
    else root.dataset.theme = originalTheme;
  });

  it('plays throttled world-action motifs and excludes disabled, audio-stage and missing-cue actions', async () => {
    let timestamp = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => timestamp);
    const preview = vi.spyOn(proceduralAudio, 'preview').mockResolvedValue(true);
    const ambient = vi.spyOn(proceduralAudio, 'startAmbientMusic').mockResolvedValue(true);
    const { container } = await mountApp({ content: loadOfficialContent() });
    tab('Atividades');
    fireEvent.pointerUp(document);
    fireEvent.pointerUp(container.querySelector('.game-app')!);
    const disabled = screen.getByRole('button', { name: 'Adicionar sessão' });
    fireEvent.pointerUp(disabled);
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Atualizar progresso' }));
    expect(preview).toHaveBeenCalledWith(
      loadOfficialContent().audioCues.get('audio:wayfarer-step'),
    );
    expect(preview).toHaveBeenCalledOnce();
    expect(ambient).toHaveBeenCalledWith(
      loadOfficialContent().audioCues.get('audio:frontier-dawn'),
    );
    expect(ambient).toHaveBeenCalledOnce();
    timestamp = 150;
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Atualizar progresso' }));
    expect(preview).toHaveBeenCalledOnce();
    timestamp = 200;
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Atualizar progresso' }));
    expect(preview).toHaveBeenCalledTimes(2);
    expect(ambient).toHaveBeenCalledTimes(2);

    const soundStage = document.createElement('section');
    soundStage.className = 'atelier-sound';
    const previewButton = document.createElement('button');
    previewButton.textContent = 'Ouvir';
    soundStage.append(previewButton);
    document.body.append(soundStage);
    fireEvent.pointerUp(previewButton);
    expect(preview).toHaveBeenCalledTimes(2);
    soundStage.remove();

    cleanup();
    const noCues = { ...loadOfficialContent(), audioCues: new Map() };
    const emptyCatalog = await mountApp({ content: noCues });
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Atualizar progresso' }));
    expect(preview).toHaveBeenCalledTimes(2);
    emptyCatalog.unmount();
  });

  it('lets the player choose and later edit gender identity', async () => {
    const { repository } = await mountApp();

    fireEvent.click(screen.getByRole('button', { name: 'Selecionar raça: Tritão' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Identidade de gênero: Não informado' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mulher' }));
    fireEvent.change(screen.getByLabelText('Nome do personagem'), {
      target: { value: 'Mira' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
    await screen.findByRole('heading', { name: 'Mira' });

    expect(repository.state?.character?.genderIdentity).toBe('woman');
    tab('Personagem');
    expect(screen.getByText(/Charme 20\/4 e Frágil 7\/1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Identidade de gênero: Mulher' }));
    fireEvent.click(screen.getByRole('option', { name: 'Não binário' }));

    await waitFor(() => expect(repository.state?.character?.genderIdentity).toBe('nonbinary'));
  });

  it('treats a saved character without gender identity as unspecified and lets the player set it', async () => {
    const state = gameWithCharacter('Legacy Triton');
    state.character!.raceId = 'triton';
    delete state.character!.genderIdentity;
    const { repository } = await mountApp({ state });
    tab('Personagem');

    expect(
      screen.getByRole('combobox', { name: 'Identidade de gênero: Não informado' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Identidade de gênero: Não informado' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mulher' }));

    await waitFor(() => expect(repository.state?.character?.genderIdentity).toBe('woman'));
  });

  it('shows the Kitsune true-name curse and persists learned names on the character sheet', async () => {
    const state = gameWithCharacter('Tsukiko');
    state.character!.raceId = 'kitsune';
    state.character!.extensions = { kitsuneTrueName: 'Tsukiko' };
    const { repository } = await mountApp({ state });
    tab('Personagem');

    expect(screen.getByRole('textbox', { name: 'Seu nome verdadeiro' })).toHaveValue('Tsukiko');
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome verdadeiro conhecido' }), {
      target: { value: 'Sora' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar nome conhecido' }));

    await waitFor(() =>
      expect(repository.state!.character!.extensions.knownTrueNames).toEqual(['Sora']),
    );
    expect(repository.state!.character!.extensions.biologicalAge).toEqual({
      startedAt: 1_000,
      startingAgeYears: 18,
    });
  });

  it('explains the Kong repeated-attack response on the character sheet', async () => {
    const state = gameWithCharacter('Wukong');
    state.character!.raceId = 'kong';
    await mountApp({ state });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Kong' })).toBeInTheDocument();
    expect(
      screen.getByText(/Idade biológica: 18 anos · Envelhecimento impedido pelo Elixir Dourado\./i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Doenças/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /memoriza ações inimigas vistas e concede Pressa 4\/1 quando a mesma ação se repete na luta/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/turno sem ação de dano, aplica Feridas Dolorosas 5\/3 e Frágil 2\/3/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Ira do Rei de Jade aplica Confusão 6\/6 e Frágil 4\/3/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Troca com Clone consome seis Cargas e troca de posição/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Nimbus voadora, que acompanha Kong com velocidade quatro vezes maior/i),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        /Tédio do Mais Forte age por último e bloqueia o Elixir contra oponentes mais fracos/i,
      ),
    ).toHaveLength(2);
    expect(screen.getByText('Voo')).toBeInTheDocument();
  });

  it('uses neutral defaults when a modded race has no racial mechanics', async () => {
    const content = loadOfficialContent();
    const human = content.races.get('human')!;
    content.races.set('human', {
      ...human,
      racialMechanics: undefined,
    } as unknown as RaceDefinition);
    const state = gameWithCharacter('Mecânica neutra');
    state.character!.raceId = 'human';
    await mountApp({ state, content });
    tab('Personagem');

    expect(screen.getByText(/Idade biológica: 18 anos\./)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Imunidades de status' })).not.toBeInTheDocument();
  });

  it('shows custom status immunity categories and non-default aging rates', async () => {
    const content = loadOfficialContent();
    const human = content.races.get('human')!;
    content.races.set('human', {
      ...human,
      racialMechanics: {
        ...human.racialMechanics!,
        statusImmunities: [],
        statusImmunityCategories: ['mod:arcane-disease'],
        biologicalAgeRateMultiplier: 0.5,
      },
    } as RaceDefinition);
    const state = gameWithCharacter('Meio ciclo');
    state.character!.raceId = 'human';
    state.character!.extensions.biologicalAge = {
      startedAt: 1_000,
      startingAgeYears: 18,
    };
    await mountApp({
      state,
      content,
      clock: () => 1_000 + 365 * 24 * 60 * 60 * 1_000,
    });
    tab('Personagem');

    expect(screen.getByText('Categoria mod:arcane-disease')).toBeInTheDocument();
    expect(screen.getByText(/Idade biológica: 18 anos · Ritmo ×0.5\./)).toBeInTheDocument();
  });

  it('makes every loaded race selectable and creates the chosen race', async () => {
    const content = loadOfficialContent();
    const modRace = {
      ...content.races.get('human')!,
      id: 'mod:starborn',
      name: 'Asteriano',
      description: 'Uma raça adicionada por mod.',
    };
    content.races.set(modRace.id, modRace);
    const { repository } = await mountApp({ content });
    const raceChoices = await screen.findByRole('group', { name: 'Raças disponíveis' });

    expect(within(raceChoices).getAllByRole('button')).toHaveLength(30);
    fireEvent.click(
      within(raceChoices).getByRole('button', { name: 'Selecionar raça: Asteriano' }),
    );
    expect(screen.getByRole('heading', { name: 'Asteriano' })).toBeInTheDocument();
    const dwarfChoice = within(raceChoices).getByRole('button', {
      name: 'Selecionar raça: Anão',
    });
    fireEvent.click(dwarfChoice);
    expect(dwarfChoice).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Anão' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Nome do personagem'), {
      target: { value: 'Ferro' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
    await screen.findByRole('heading', { name: 'Ferro' });

    expect(repository.state?.character).toMatchObject({ name: 'Ferro', raceId: 'dwarf' });
  });

  it('authors the Mutant Gene X in character creation and saves its declared properties', async () => {
    const { repository } = await mountApp();
    const raceChoices = await screen.findByRole('group', { name: 'Raças disponíveis' });
    fireEvent.click(within(raceChoices).getByRole('button', { name: 'Selecionar raça: Mutante' }));

    const createButton = screen.getByRole('button', { name: 'Criar personagem' });
    fireEvent.change(screen.getByLabelText('Nome da habilidade'), { target: { value: '' } });
    expect(createButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Nome da habilidade'), {
      target: { value: 'Lança Vulcânica' },
    });
    fireEvent.change(screen.getByLabelText('Descrição da habilidade'), {
      target: { value: 'Projeta uma lança de fogo que atravessa o campo.' },
    });
    fireEvent.change(screen.getByLabelText('Dano base'), { target: { value: '730' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Canal de dano: Físico' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mágico' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Afinidade elemental: Sem elemento' }));
    fireEvent.click(screen.getByRole('option', { name: 'Fogo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
    await screen.findByRole('heading', { name: 'Aventureiro' });

    expect(repository.state?.character).toMatchObject({
      raceId: 'mutant',
      extensions: {
        mutantGeneX: {
          name: 'Lança Vulcânica',
          description: 'Projeta uma lança de fogo que atravessa o campo.',
          'damage.amount': 730,
          'damage.channel': 'magical',
          'damage.element': 'fire',
        },
      },
    });
    tab('Personagem');
    expect(await screen.findByRole('heading', { name: 'Lança Vulcânica' })).toBeInTheDocument();
    expect(screen.getByText('Dano base')).toBeInTheDocument();
    expect(screen.getByText('Mágico')).toBeInTheDocument();
    expect(screen.getByText('Fogo')).toBeInTheDocument();
  });

  it('shows mod-authored actions with template fallbacks in the racial character sheet', async () => {
    const content = loadOfficialContent();
    const authoredAction: NonNullable<RaceDefinition['combatActions']>[number] = {
      id: 'mod:authored-attack',
      name: 'Forma Autoral',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'physical',
        properties: [],
        origin: { kind: 'mod', id: 'mod:authored-attack' },
      },
      authoring: {
        extensionKey: 'modAuthoredAction',
        uniquePerCharacter: false,
        fields: [
          {
            property: 'damage.amount',
            input: 'number',
            label: 'Dano autoral',
            required: false,
          },
        ],
      },
    };
    const modRace = {
      ...content.races.get('human')!,
      id: 'mod:authoring-race',
      name: 'Raça Autoral',
      combatActions: [authoredAction],
    };
    content.races.set(modRace.id, modRace);
    const state = gameWithCharacter();
    state.character!.raceId = modRace.id;
    const { repository } = await mountApp({ state, content });
    tab('Personagem');

    expect(await screen.findByRole('heading', { name: 'Forma Autoral' })).toBeInTheDocument();
    const damageRow = screen.getByText('Dano autoral').closest('div');
    expect(damageRow?.querySelector('dd')?.textContent).toBe('');
    expect(repository.state?.character?.raceId).toBe(modRace.id);
  });

  it('renders the character sheet when a saved race has no current content actions', async () => {
    const content = loadOfficialContent();
    const raceWithoutActions = {
      ...content.races.get('human')!,
      id: 'mod:empty-action-race',
      name: 'Raça sem ações',
      combatActions: undefined,
    };
    content.races.set(raceWithoutActions.id, raceWithoutActions);
    const state = gameWithCharacter();
    state.character!.raceId = raceWithoutActions.id;
    await mountApp({ state, content });
    tab('Personagem');

    expect(await screen.findByRole('heading', { name: 'Raça sem ações' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Habilidades autorais' })).not.toBeInTheDocument();
  });

  it('does not allow character creation when the active content has no race', async () => {
    const content = loadOfficialContent();
    content.races.clear();
    await mountApp({ content });

    expect(screen.getByText('Nenhuma raça está disponível neste conteúdo.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar personagem' })).toBeDisabled();
  });

  it('does not allow character creation when the active content has no class', async () => {
    const content = loadOfficialContent();
    content.classes.clear();
    await mountApp({ content });

    expect(screen.getByRole('button', { name: 'Criar personagem' })).toBeDisabled();
  });

  it('shows absorbed Chi among recent activity events', async () => {
    const state = gameWithCharacter();
    state.events.push(
      {
        id: 'aura-chi-reward',
        type: 'attribute.increased',
        occurredAt: 999,
        attributeId: 'energy:chi',
        amount: 200,
        total: 215,
      },
      {
        id: 'physical-reward',
        type: 'attribute.increased',
        occurredAt: 998,
        attributeId: 'physical:strength',
        amount: 5,
        total: 15,
      },
      {
        id: 'mod-attribute-reward',
        type: 'attribute.increased',
        occurredAt: 997,
        attributeId: 'unknown',
        amount: 1,
        total: 1,
      },
      {
        id: 'activity-reward',
        type: 'reward.granted',
        occurredAt: 996,
        sessionId: 'activity-session',
        rewardId: 'activity-reward',
      },
    );

    await mountApp({ state });

    expect(await screen.findByText('+200 Chi')).toBeInTheDocument();
    expect(screen.getByText('+5 Força')).toBeInTheDocument();
    expect(screen.getByText('+1 unknown')).toBeInTheDocument();
    expect(screen.getByText('Sessão concluída')).toBeInTheDocument();
  });

  it('lets a Slime digest organic inventory materials and persists the recovered HP', async () => {
    const state = gameWithCharacter('Gel');
    state.character!.raceId = 'slime';
    state.character!.attributes.physical.vigor = 20;
    state.character!.extensions.combatHp = 5;
    state.character!.inventory['wild-herb'] = 1;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });

    tab('Personagem');
    expect(screen.getByText(/cada unidade restaura até 10 HP/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    fireEvent.click(screen.getByRole('button', { name: 'Digerir Erva silvestre' }));

    await waitFor(() => {
      expect(repository.state?.character?.extensions.combatHp).toBe(15);
      expect(repository.state?.character?.inventory['wild-herb']).toBe(0);
    });
    expect(repository.state?.events.map(({ type }) => type)).toEqual([
      'item.consumed',
      'resource.restored',
    ]);
  });

  it('lets a Slime select amorphous disguises and save a witnessed appearance', async () => {
    const state = gameWithCharacter('Gel');
    state.character!.raceId = 'slime';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.click(screen.getByRole('button', { name: 'Forma humanoide' }));
    await waitFor(() => expect(repository.state?.character?.racialForm).toBe('humanoid'));
    fireEvent.click(screen.getByRole('button', { name: 'Forma de objeto' }));
    await waitFor(() => expect(repository.state?.character?.racialForm).toBe('object'));
    fireEvent.click(screen.getByRole('button', { name: 'Aparência testemunhada' }));
    await waitFor(() => expect(repository.state?.character?.racialForm).toBe('witnessed-face'));
    await screen.findByLabelText('Pessoa cuja aparência foi vista');
    fireEvent.change(screen.getByLabelText('Pessoa cuja aparência foi vista'), {
      target: { value: 'Capitã Íris' },
    });

    await waitFor(() =>
      expect(repository.state?.character?.extensions.racialAppearance).toBe('Capitã Íris'),
    );
    expect(screen.getByText(/Aparência ativa: Capitã Íris/)).toBeInTheDocument();
  });

  it('shows active persistent combat effects and their tracked sources on the character sheet', async () => {
    const state = gameWithCharacter('Aurelia');
    const blessingExpiresAt = Date.now() + 60_000;
    state.character!.raceId = 'elf';
    state.character!.extensions.persistentCombatEffects = [
      {
        id: 'race:elf-profane-defeat-penalty',
        category: 'debuff',
        potency: 4,
        counter: 0,
        persistent: true,
        sourcePotencies: { 'core:profane-opponent': 4 },
      },
      { id: 'test:unresolved-combat-effect', category: 'buff', counter: 0, persistent: true },
      {
        id: 'core:blessing',
        category: 'buff',
        potency: 1,
        counter: 0,
        persistent: true,
        expiresAtWorldTime: blessingExpiresAt,
      },
    ];
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Efeitos de combate ativos' })).toBeInTheDocument();
    expect(screen.getByText('Soberba Ferida')).toBeInTheDocument();
    expect(screen.getByText(/Potência 4/)).toBeInTheDocument();
    expect(screen.getByText(/core:profane-opponent/)).toBeInTheDocument();
    expect(screen.getByText('test:unresolved-combat-effect').parentElement).toHaveTextContent(
      'Potência 1 · permanente',
    );
    expect(screen.getByText('Benção').parentElement).toHaveTextContent(
      `Potência 1 · até ${new Date(blessingExpiresAt).toISOString()} UTC`,
    );
  });

  it('shows flight and active Celestial traversal on the character sheet', async () => {
    const state = gameWithCharacter('Eos');
    state.character!.raceId = 'ghost';
    state.character!.level = 100;
    state.character!.energy = {
      affinity: 'unaffiliated',
      unaffiliatedStage: 'celestial-restriction',
      reserves: {},
    };
    const content = loadOfficialContent();
    const ghost = content.races.get('ghost')!;
    content.races.set('ghost', {
      ...ghost,
      traversalCapabilities: [...(ghost.traversalCapabilities ?? []), 'mod:gliding'],
    });
    await mountApp({ state, content });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Mobilidade e travessia' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Mobilidade e travessia' }).parentElement,
    ).toHaveTextContent(/Voo.*mod:gliding.*Salto aéreo.*Caminhada em paredes/);
    expect(
      screen.getByText(/salto aéreo e caminhada em paredes para rotas verticais de Caelum/),
    ).toBeInTheDocument();
  });

  it('shows Triton underwater breathing as an active traversal capability', async () => {
    const state = gameWithCharacter('Coral');
    state.character!.raceId = 'triton';
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(
      screen.getByRole('heading', { name: 'Mobilidade e travessia' }).parentElement,
    ).toHaveTextContent('Respiração subaquática');
  });

  it('shows Yordle innocence, automatic teleport, and wall-walking on the character sheet', async () => {
    const state = gameWithCharacter('Pip');
    state.character!.raceId = 'yordle';
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(
      screen.getByText(
        /Ataques comuns preservam ao menos 50% do HP máximo do alvo até que alguém do grupo seja ferido/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Inocência Obrigatória limita a violência/)).toBeInTheDocument();
    expect(
      screen.getByText(/Enganos sociais: Charme de fontes capazes de enganar dura o dobro/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Técnicas raciais automáticas' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Magia Yordle: Teleporte curto/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Mobilidade e travessia' }).parentElement,
    ).toHaveTextContent(/Voo.*Caminhada em paredes/);
  });

  it('shows the Dwarf refined-weapon penalty on the racial character sheet', async () => {
    const state = gameWithCharacter('Brom');
    state.character!.raceId = 'dwarf';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getAllByText(/Redução de Ataque 6\/1 antes do golpe/)).toHaveLength(2);
    expect(screen.getByText(/Magia progride com metade do XP por atividade/)).toBeInTheDocument();
    expect(
      screen.getByText(/Passo Preciso: movimentos finos aceleram 40% no primeiro turno/),
    ).toBeInTheDocument();
    expect(screen.getByText('Magia:').parentElement).toHaveTextContent(/XP de skill ×0.5 \(-50%\)/);
    const height = screen.getByLabelText('Altura do Anão em metros');
    expect(height).toHaveAttribute('max', '1.4');
    fireEvent.change(height, { target: { value: '1.35' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar altura' }));
    await waitFor(() =>
      expect(repository.state?.character?.extensions.dwarfHeightMeters).toBe(1.35),
    );
  });

  it('saves the Feral Animal Side and social-instinct choice from the character sheet', async () => {
    const state = gameWithCharacter('Lobo');
    state.character!.raceId = 'feral';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(
      screen.getByRole('heading', { name: 'Lado Animal e instinto social' }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Espécie animal'), { target: { value: 'Lobo' } });
    fireEvent.change(screen.getByLabelText('Alteração corporal e sentidos'), {
      target: { value: 'Audição ampliada' },
    });
    fireEvent.change(screen.getByLabelText('Modificador corporal configurado'), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText('Nome da habilidade automática'), {
      target: { value: 'Mordida' },
    });
    fireEvent.change(screen.getByLabelText('Como a habilidade funciona'), {
      target: { value: 'Morde o alvo mais fraco.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hábito Solitário' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Lado Animal' }));

    await waitFor(() =>
      expect(repository.state?.character?.feralProfile).toMatchObject({
        animal: 'Lobo',
        bodyAttribute: 'strength',
        bodyBonus: 5,
        abilityName: 'Mordida',
        attackAttribute: 'strength',
        socialMode: 'solitary_habit',
      }),
    );
    expect(
      screen.getByText(/Ferais de mesmo animal coordenam seu foco sem copiar habilidades/),
    ).toBeInTheDocument();
  });

  it('saves Giant height from the racial sheet and previews the scaled combat benefits', async () => {
    const state = gameWithCharacter('Jotun');
    state.character!.raceId = 'giant';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('list', { name: 'Prioridade das técnicas raciais' })).toHaveTextContent(
      'Megadorza: Erguer Muralha',
    );
    expect(screen.getByText(/Molda Terra ou estruturas rígidas/)).toBeInTheDocument();
    const heightInput = screen.getByLabelText('Altura do Gigante em metros');
    expect(heightInput).toHaveValue(5);
    fireEvent.change(heightInput, { target: { value: '8' } });
    expect(screen.getByText(/Aumento de Ataque:/).closest('li')).toHaveTextContent('Potência 4');
    expect(screen.getByText(/Proteção:/).closest('li')).toHaveTextContent('Potência 2');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar altura' }));

    await waitFor(() => {
      expect(repository.state?.character?.extensions.giantHeightMeters).toBe(8);
    });
  });

  it('shows Elemental Body automatic defenses and their Blessing cost on the racial sheet', async () => {
    const state = gameWithCharacter('Elemental');
    state.character!.raceId = 'elemental';
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const actions = screen.getByRole('list', { name: 'Prioridade das técnicas raciais' });
    expect(actions).toHaveTextContent('Corpo Elementar: Escudo');
    expect(actions).toHaveTextContent('Corpo Elementar: Proteção');
    expect(actions).toHaveTextContent(/Gasta duas Bençãos/);
    expect(actions).toHaveTextContent('exige 2 Bençãos');
    const explosion = screen.getByText(/A afinidade escolhida reduz.*Explosão Elemental/s);
    expect(explosion).toHaveTextContent(/Aumento de Ataque 4\/1/);
    expect(explosion).toHaveTextContent(/dano pesado.*8 Cargas.*Escudo 10\/4/);
    expect(screen.getByText(/Monstros não atacam naturalmente o Elemental/)).toBeInTheDocument();
    expect(
      screen.getByText(/Amigo da Natureza: no combate automático, prioriza alvos declarados/),
    ).toBeInTheDocument();
  });

  it('shows the Human work bonus for each configured profession on the racial sheet', async () => {
    const state = gameWithCharacter('Aria');
    const content = loadOfficialContent();
    const human = content.races.get('human')!;
    const races = new Map(content.races).set('human', {
      ...human,
      activityBonuses: [
        ...human.activityBonuses!.map((bonus) =>
          bonus.skillId === 'mining-skill' ? { ...bonus, skillExperienceMultiplier: 1.5 } : bonus,
        ),
        { skillId: 'unknown-profession', yieldMultiplier: 2 },
      ],
    });
    await mountApp({ state, content: { ...content, races } });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Bônus de atividades' })).toBeInTheDocument();
    expect(screen.getByText('Forja:').parentElement).toHaveTextContent(/produção ×3 \(\+200%\)/);
    expect(screen.getByText('Mineração:').parentElement).toHaveTextContent(
      /produção ×3 \(\+200%\)/,
    );
    expect(screen.getByText('Mineração:').parentElement).toHaveTextContent(
      /XP de skill ×1.5 \(\+50%\)/,
    );
    expect(screen.getByText('unknown-profession:').parentElement).toHaveTextContent(
      /produção ×2 \(\+100%\)/,
    );
  });

  it('lets Humans author a persistent talent with an executable attribute effect', async () => {
    const state = gameWithCharacter('Aria');
    state.character!.level = 200;
    state.character!.prodigy = { archetype: 'intellectual', unlockedAtLevel: 20 };
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Talentos autorais' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar talento' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Nome do talento'), {
      target: { value: 'Hiperforça de Aria' },
    });
    fireEvent.change(screen.getByLabelText('Descrição autoral'), {
      target: { value: 'A personagem concentra potência nos golpes.' },
    });
    fireEvent.change(screen.getByLabelText('Bônus permanente'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar talento' }));

    await waitFor(() => expect(repository.state?.character?.racialTalents).toHaveLength(1));
    expect(repository.state?.character?.racialTalents?.[0]).toMatchObject({
      name: 'Hiperforça de Aria',
      effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 20 },
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Talento nível 1 · escolhido/ })).toBeDisabled(),
    );
    await waitFor(() =>
      expect(screen.getByText(/Bônus ativo physical:strength: \+20/)).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Talento nível 200' }));
    fireEvent.change(screen.getByLabelText('Nome do talento'), {
      target: { value: 'Aceleração Cognitiva' },
    });
    fireEvent.change(screen.getByLabelText('Descrição autoral'), {
      target: { value: 'Treina Velocidade de forma concentrada.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Treinamento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Velocidade' }));
    fireEvent.change(screen.getByLabelText('Multiplicador'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar talento' }));
    await waitFor(() => expect(repository.state?.character?.racialTalents).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: 'Talento adicional de Prodígio' }));
    fireEvent.change(screen.getByLabelText('Nome do talento'), {
      target: { value: 'Memória de Forja' },
    });
    fireEvent.change(screen.getByLabelText('Descrição autoral'), {
      target: { value: 'Aprende técnicas de forja rapidamente.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Aprendizado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forja' }));
    fireEvent.change(screen.getByLabelText('Multiplicador'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar talento' }));
    await waitFor(() => expect(repository.state?.character?.racialTalents).toHaveLength(3));
    expect(screen.getByText(/Treinamento Velocidade ×1.5/)).toBeInTheDocument();
    expect(screen.getByText(/XP de Forja ×2/)).toBeInTheDocument();
  });

  it('lets a Human talent define an automatic attack with a selected status', async () => {
    const state = gameWithCharacter('Aria');
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.change(screen.getByLabelText('Nome do talento'), {
      target: { value: 'Golpe de Impacto' },
    });
    fireEvent.change(screen.getByLabelText('Descrição autoral'), {
      target: { value: 'Atordoa automaticamente o adversário mais vulnerável.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ação automática' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ataque' }));
    fireEvent.change(screen.getByLabelText('Valor da ação'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Alvo da ação: Inimigo com menos HP' }));
    fireEvent.click(screen.getByRole('option', { name: 'Inimigo atual' }));
    fireEvent.click(
      screen.getByRole('combobox', { name: 'Efeito de status: Sem efeito adicional' }),
    );
    fireEvent.click(screen.getByRole('option', { name: 'Atordoamento' }));
    fireEvent.change(screen.getByLabelText('Potência do status'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Duração do status'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar talento' }));

    await waitFor(() => expect(repository.state?.character?.racialTalents).toHaveLength(1));
    expect(repository.state?.character?.racialTalents?.[0]?.effect).toEqual({
      type: 'combat_action',
      action: {
        kind: 'attack',
        target: 'enemy',
        amount: 45,
        status: { id: 'core:stun', category: 'control', potency: 2, counter: 2 },
      },
    });
    expect(screen.getByText(/Ação automática: Ataque; 45 de dano/)).toBeInTheDocument();
  });

  it('lets a Human talent automatically heal the ally with the lowest HP', async () => {
    const state = gameWithCharacter('Aria');
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.change(screen.getByLabelText('Nome do talento'), {
      target: { value: 'Primeiros Socorros' },
    });
    fireEvent.change(screen.getByLabelText('Descrição autoral'), {
      target: { value: 'Cuida automaticamente do aliado mais ferido.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ação automática' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cura' }));
    fireEvent.change(screen.getByLabelText('Valor da cura'), { target: { value: '35' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar talento' }));

    await waitFor(() => expect(repository.state?.character?.racialTalents).toHaveLength(1));
    expect(repository.state?.character?.racialTalents?.[0]?.effect).toEqual({
      type: 'combat_action',
      action: { kind: 'heal', target: 'lowest_ally_hp', amount: 35 },
    });
    expect(screen.getByText(/Ação automática: Cura; 35 de cura/)).toBeInTheDocument();
  });

  it('shows racial immunities, transformations, and element choices in the character sheet', async () => {
    const state = gameWithCharacter('Vera');
    state.character!.raceId = 'vampire';
    state.character!.level = 1;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Vampiro' })).toBeInTheDocument();
    expect(screen.getByText(/entrada em residências sem convite/)).toBeInTheDocument();
    expect(screen.getByText(/Sangue é uma afinidade elemental extra inata/)).toBeInTheDocument();
    expect(screen.getByText(/Chicote de Sangue atinge inimigos/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Transformações raciais' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Demoníaca · nível 100/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Lobo gigante' }));
    await waitFor(() => expect(repository.state?.character?.racialForm).toBe('wolf'));
    expect(screen.getByText(/Ativa: Lobo gigante/)).toBeInTheDocument();
    expect(screen.getByText(/Efeitos ao entrar em combate:/)).toHaveTextContent('Pressa');
    fireEvent.click(screen.getByRole('button', { name: 'Lobo gigante' }));
    await waitFor(() => expect(repository.state?.character?.racialForm).toBeUndefined());

    cleanup();
    const dwarf = gameWithCharacter('Borin');
    dwarf.character!.raceId = 'dwarf';
    await mountApp({ state: dwarf, content: loadOfficialContent() });
    tab('Personagem');
    expect(screen.getByRole('heading', { name: 'Anão' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Imunidades de status' })).toBeInTheDocument();

    cleanup();
    const dragon = gameWithCharacter('Ignis');
    dragon.character!.raceId = 'dragon';
    const { repository: dragonRepository } = await mountApp({
      state: dragon,
      content: loadOfficialContent(),
    });
    tab('Personagem');
    expect(screen.getByText(/Ativa: Forma humanoide/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Forma humanoide' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Forma parcial' }));
    await waitFor(() => expect(dragonRepository.state?.character?.racialForm).toBe('partial'));
    expect(screen.getByText(/Ativa: Forma parcial/)).toBeInTheDocument();

    cleanup();
    const dragonborn = gameWithCharacter('Saphira');
    dragonborn.character!.raceId = 'dragonborn';
    const { repository: dragonbornRepository } = await mountApp({
      state: dragonborn,
      content: loadOfficialContent(),
    });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name: 'Fogo' }));
    await waitFor(() => expect(screen.getByText(/sopro e garras/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Fogo' }));
    await waitFor(() => expect(screen.queryByText(/sopro e garras/)).toBeNull());
    const dragonbornForms = screen.getByRole('group', { name: 'Transformações raciais' });
    expect(within(dragonbornForms).getByRole('button', { name: 'Escamas' })).toBeInTheDocument();
    expect(
      within(dragonbornForms).getByRole('button', { name: 'Forma Alada' }),
    ).toBeInTheDocument();
    expect(
      within(dragonbornForms).getByRole('button', { name: 'Forma Híbrida' }),
    ).toBeInTheDocument();
    const dragonbornActions = screen.getByRole('list', { name: 'Prioridade das técnicas raciais' });
    expect(dragonbornActions).toHaveTextContent('exige 2 Fúria');
    expect(dragonbornActions).toHaveTextContent('exige 4 Fúria');
    expect(dragonbornActions).toHaveTextContent('exige 6 Fúria');
    expect(
      screen.getByText(/Sem Fúria nem 4 Cargas por três turnos próprios, acumula Frágil/),
    ).toBeInTheDocument();
    fireEvent.click(within(dragonbornForms).getByRole('button', { name: 'Forma Híbrida' }));
    await waitFor(() => expect(dragonbornRepository.state?.character?.racialForm).toBe('hybrid'));
  });

  it('lets Kong configure bronze skin against the Jade King wrath in the character sheet', async () => {
    const state = gameWithCharacter('Kong');
    state.character!.raceId = 'kong';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const stance = screen.getByRole('group', { name: 'Postura contra a Ira do Rei de Jade' });
    expect(within(stance).getByRole('button', { name: 'Ira do Rei de Jade' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(stance).getByRole('button', { name: 'Pele de Bronze' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.kongJadeWrathMode).toBe('bronze-skin'),
    );
    expect(within(stance).getByText('Escolhida: Pele de Bronze.')).toBeInTheDocument();
  });

  it('lets Elementals select true form and configure its unbounded size', async () => {
    const state = gameWithCharacter('Ari');
    state.character!.raceId = 'elemental';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const forms = screen.getByRole('group', { name: 'Transformações raciais' });
    expect(within(forms).getByRole('button', { name: 'Forma Verdadeira' })).toBeEnabled();
    fireEvent.click(within(forms).getByRole('button', { name: 'Forma Verdadeira' }));
    await waitFor(() => expect(repository.state?.character?.racialForm).toBe('true-form'));
    expect(screen.getByText(/Ativa: Forma Verdadeira/)).toBeInTheDocument();

    const height = screen.getByLabelText('Altura da Forma Verdadeira em metros');
    expect(height).toHaveValue(1.7);
    fireEvent.change(height, { target: { value: '3.25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar altura' }));
    await waitFor(() =>
      expect(repository.state?.character?.extensions.elementalTrueFormHeightMeters).toBe(3.25),
    );
  });

  it('lets Demons choose and clear a favorite negative emotion in the character sheet', async () => {
    const state = gameWithCharacter('Vera');
    state.character!.raceId = 'demon';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const preference = screen.getByRole('group', { name: 'Emoção favorita' });
    expect(
      within(preference).getByText(/ao infligi-lo, recebe Aumento de Ataque 7\/1/),
    ).toBeInTheDocument();
    fireEvent.click(within(preference).getByRole('button', { name: 'Terror' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.favoriteEmotionStatusId).toBe(
        'core:terror',
      ),
    );
    expect(within(preference).getByText('Escolhida: Terror.')).toBeInTheDocument();
    fireEvent.click(within(preference).getByRole('button', { name: 'Terror' }));
    await waitFor(() =>
      expect(
        repository.state?.character?.racialPreferences?.favoriteEmotionStatusId,
      ).toBeUndefined(),
    );
    fireEvent.click(within(preference).getByRole('button', { name: 'Terror' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.favoriteEmotionStatusId).toBe(
        'core:terror',
      ),
    );
    fireEvent.click(within(preference).getByRole('button', { name: 'Nenhuma' }));
    await waitFor(() =>
      expect(
        repository.state?.character?.racialPreferences?.favoriteEmotionStatusId,
      ).toBeUndefined(),
    );
  });

  it('lets Demons configure obedience or defiance toward a much stronger Demon', async () => {
    const state = gameWithCharacter('Vera');
    state.character!.raceId = 'demon';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const hierarchy = screen.getByRole('group', { name: 'Hierarquia demoníaca' });
    expect(within(hierarchy).getByRole('button', { name: 'Obedecer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(hierarchy).getByRole('button', { name: 'Desobedecer' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.demonObedience).toBe('defy'),
    );
    expect(within(hierarchy).getByText(/Atordoamento 0\/1 e Frágil 7\/1/)).toBeInTheDocument();
  });

  it('lets Angels configure obedience or defiance toward a celestial superior', async () => {
    const state = gameWithCharacter('Ari');
    state.character!.raceId = 'angel';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const hierarchy = screen.getByRole('group', { name: 'Hierarquia celestial' });
    expect(screen.getByText('Compreende todas as línguas.')).toBeInTheDocument();
    expect(screen.getByText('Fala: Celestial.')).toBeInTheDocument();
    expect(within(hierarchy).getByRole('button', { name: 'Obedecer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(hierarchy).getByRole('button', { name: 'Desobedecer' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.angelObedience).toBe('defy'),
    );
    expect(
      within(hierarchy).getByText(/Atordoamento 0\/8 \(máximo global de 5 turnos\) e Frágil 8\/8/),
    ).toBeInTheDocument();
  });

  it('uses the Angel language trait to unlock Celestial inscription study', async () => {
    const content = loadOfficialContent();
    const humanState = gameWithCharacter('Lys');
    humanState.character!.level = 100;
    await mountApp({ state: humanState, content });
    tab('Atividades');
    const humanCard = screen
      .getByRole('heading', { name: 'Leitura de inscrições celestiais' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(humanCard!).getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByText('Compreensão: Celestial.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await waitFor(() =>
      expect(screen.getByText('Activity requires understanding Celestial.')).toBeInTheDocument(),
    );

    cleanup();
    const angelState = gameWithCharacter('Ari');
    angelState.character!.raceId = 'angel';
    angelState.character!.level = 100;
    const { repository } = await mountApp({ state: angelState, content });
    tab('Atividades');
    const angelCard = screen
      .getByRole('heading', { name: 'Leitura de inscrições celestiais' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(angelCard!).getByRole('button', { name: 'Adicionar à fila' }));
    await waitFor(() => expect(repository.state?.queue).toHaveLength(1));
  });

  it('shows the Bandobosque portal requirement and enables its activity for Yordles', async () => {
    const content = loadOfficialContent();
    const human = gameWithCharacter('Bandobosque visitor');
    await mountApp({ state: human, content });
    tab('Atividades');
    const lockedCard = screen
      .getByRole('heading', { name: 'Bandobosque: coleta de comida roxa' })
      .closest<HTMLElement>('.activity-card');
    expect(within(lockedCard!).getByText(/Portal para Bandobosque/)).toBeInTheDocument();
    expect(within(lockedCard!).getByRole('button', { name: 'Adicionar à fila' })).toBeDisabled();

    cleanup();
    const yordle = gameWithCharacter('Portal Yordle');
    yordle.character!.raceId = 'yordle';
    const { repository } = await mountApp({ state: yordle, content });
    tab('Atividades');
    const availableCard = screen
      .getByRole('heading', { name: 'Bandobosque: coleta de comida roxa' })
      .closest<HTMLElement>('.activity-card');
    const queueButton = within(availableCard!).getByRole('button', { name: 'Adicionar à fila' });
    expect(queueButton).toBeEnabled();
    fireEvent.click(queueButton);
    await waitFor(() => expect(repository.state?.queue).toHaveLength(1));
  });

  it('explains Angel moral consequences and queued status on the character sheet', async () => {
    const state = gameWithCharacter('Ari');
    state.character!.raceId = 'angel';
    state.character!.extensions.pendingCombatStartEffects = [
      {
        id: 'core:confusion',
        category: 'control',
        potency: 15,
        counter: 4,
        source: { kind: 'race', id: 'angel' },
      },
    ];
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Consequências morais' })).toBeInTheDocument();
    expect(screen.getAllByText(/Ações malignas/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Confusão · Potência 15 · Duração 4 turnos/).length).toBeGreaterThan(
      0,
    );
    const pendingEffects = screen
      .getByRole('heading', { name: 'Consequências pendentes' })
      .closest<HTMLElement>('.racial-trait-group');
    expect(pendingEffects).not.toBeNull();
    expect(within(pendingEffects!).getByRole('listitem')).toHaveTextContent(
      /Confusão.*Potência 15.*aplica no próximo combate/,
    );
  });

  it('uses configured moral labels and defaults for sparse status declarations', async () => {
    const content = loadOfficialContent();
    const angel = content.races.get('angel')!;
    content.races.set('angel', {
      ...angel,
      racialMechanics: {
        ...angel.racialMechanics!,
        moralConsequences: {
          good: [{ id: 'mod:unknown-moral-effect', category: 'buff' }],
          neutral: undefined,
          evil: [{ id: 'core:protection', category: 'buff', potency: 0, counter: 0 }],
          other: [{ id: 'mod:neutral-moral-effect', category: 'control' }],
        },
      },
    } as unknown as RaceDefinition);
    const state = gameWithCharacter('Ari');
    state.character!.raceId = 'angel';
    state.character!.extensions.pendingCombatStartEffects = [
      { id: 'mod:pending-moral-effect', category: 'control' },
    ];
    await mountApp({ state, content });
    tab('Personagem');

    const moralEffects = screen
      .getByRole('heading', { name: 'Consequências morais' })
      .closest<HTMLElement>('.racial-trait-group');
    expect(moralEffects).not.toBeNull();
    expect(within(moralEffects!).getByText(/mod:unknown-moral-effect/)).toHaveTextContent(
      /Ações benignas.*Potência 1.*Duração 1 turno/,
    );
    expect(within(moralEffects!).getByText(/Proteção/)).toHaveTextContent(
      /Ações malignas.*Potência 1.*Duração 1 turno/,
    );
    expect(within(moralEffects!).getByText(/mod:neutral-moral-effect/)).toHaveTextContent(
      /Ações neutras.*Potência 1.*Duração 1 turno/,
    );
    const pendingEffects = screen
      .getByRole('heading', { name: 'Consequências pendentes' })
      .closest<HTMLElement>('.racial-trait-group');
    expect(pendingEffects).not.toBeNull();
    expect(within(pendingEffects!).getByRole('listitem')).toHaveTextContent(
      /mod:pending-moral-effect.*Potência 1.*Duração 1 turno/,
    );
  });

  it('shows the moral alignment of a declared activity before starting it', async () => {
    const state = gameWithCharacter('Ari');
    state.character!.level = 100;
    await mountApp({ state, content: loadOfficialContent() });
    tab('Atividades');
    const card = screen
      .getByRole('heading', { name: 'Furto de bolsos' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(card!).getByRole('button', { name: 'Ver detalhes' }));

    expect(screen.getByText('Alinhamento moral: maligno.')).toBeInTheDocument();
  });

  it('shows benign and neutral activity alignments', async () => {
    for (const [alignment, label] of [
      ['good', 'benigno'],
      ['neutral', 'neutro'],
    ] as const) {
      const content = loadOfficialContent();
      const activity = content.activities.get('lift-purse')!;
      content.activities.set(activity.id, { ...activity, moralAlignment: alignment });
      const state = gameWithCharacter('Ari');
      state.character!.level = 100;
      await mountApp({ state, content });
      tab('Atividades');
      const card = screen
        .getByRole('heading', { name: 'Furto de bolsos' })
        .closest<HTMLElement>('.activity-card');
      fireEvent.click(within(card!).getByRole('button', { name: 'Ver detalhes' }));

      expect(screen.getByText(`Alinhamento moral: ${label}.`)).toBeInTheDocument();
      cleanup();
    }
  });

  it('shows explicit racial languages, unknown language IDs, and empty language lists', async () => {
    const content = loadOfficialContent();
    const human = content.races.get('human')!;
    const state = gameWithCharacter('Lex');
    const customRace: RaceDefinition = {
      ...human,
      racialMechanics: {
        ...human.racialMechanics!,
        languageCapabilities: {
          understandsAll: false,
          understands: ['language:celestial', 'language:unknown'],
          speaks: ['language:unknown'],
        },
      },
    };
    content.races.set(human.id, customRace);
    await mountApp({ state, content });
    tab('Personagem');

    expect(screen.getByText('Compreende: Celestial, language:unknown.')).toBeInTheDocument();
    expect(screen.getByText('Fala: language:unknown.')).toBeInTheDocument();

    cleanup();
    const emptyContent = loadOfficialContent();
    const emptyHuman = emptyContent.races.get('human')!;
    emptyContent.races.set('human', {
      ...emptyHuman,
      racialMechanics: {
        ...emptyHuman.racialMechanics!,
        languageCapabilities: { understandsAll: false, understands: [], speaks: [] },
      },
    });
    await mountApp({ state, content: emptyContent });
    tab('Personagem');
    expect(screen.getByText('Compreende: nenhum idioma racial listado.')).toBeInTheDocument();
    expect(screen.queryByText(/^Fala:/)).toBeNull();
  });

  it('shows Triton language exclusions and lets the player learn one language after level 100', async () => {
    const state = gameWithCharacter('Tritão');
    state.character!.raceId = 'triton';
    state.character!.level = 99;
    const { repository } = await mountApp({ state });
    tab('Personagem');

    expect(screen.getByText('Sentidos Imprecisos:')).toBeInTheDocument();
    expect(
      screen.getByText(/precisão dos ataques diminui em 20 pontos percentuais/),
    ).toBeInTheDocument();

    expect(
      screen.getByText('Compreende todas as línguas exceto Draconiano e Demoníaco.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Fala todos os idiomas exceto Draconiano e Demoníaco.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Pode aprender um idioma adicional no nível 100.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /Aprender idioma adicional/ })).toBeNull();
    cleanup();

    const advancedState = gameWithCharacter('Tritão avançado');
    advancedState.character!.raceId = 'triton';
    advancedState.character!.level = 100;
    const advanced = await mountApp({ state: advancedState });
    tab('Personagem');
    fireEvent.click(
      screen.getByRole('combobox', { name: 'Aprender idioma adicional: Selecione um idioma' }),
    );
    fireEvent.click(screen.getByRole('option', { name: 'Selecione um idioma' }));
    expect(
      advanced.repository.state?.character?.extensions.tritonAdditionalLanguage,
    ).toBeUndefined();

    fireEvent.click(
      screen.getByRole('combobox', { name: 'Aprender idioma adicional: Selecione um idioma' }),
    );
    fireEvent.click(screen.getByRole('option', { name: 'Draconiano' }));

    await waitFor(() => {
      expect(advanced.repository.state?.character?.extensions.tritonAdditionalLanguage).toBe(
        'language:draconian',
      );
    });
    expect(screen.getByText('Compreende todas as línguas exceto Demoníaco.')).toBeInTheDocument();
    expect(screen.getByText('Fala todos os idiomas exceto Demoníaco.')).toBeInTheDocument();
    expect(screen.getByText('Idioma adicional aprendido: Draconiano.')).toBeInTheDocument();
    expect(repository.state?.character?.extensions.tritonAdditionalLanguage).toBeUndefined();
  });

  it('shows spoken language requirements by name and stable ID', async () => {
    const content = loadOfficialContent();
    const study = content.activities.get('read-celestial-inscriptions')!;
    content.activities.set(study.id, {
      ...study,
      languageRequirements: {
        understands: ['language:celestial', 'language:missing'],
        speaks: ['language:celestial', 'language:missing'],
      },
    });
    const state = gameWithCharacter('Lex');
    state.character!.level = 100;
    await mountApp({ state, content });
    tab('Atividades');
    const card = screen
      .getByRole('heading', { name: 'Leitura de inscrições celestiais' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(card!).getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByText('Compreensão: Celestial, language:missing.')).toBeInTheDocument();
    expect(screen.getByText('Fala: Celestial, language:missing.')).toBeInTheDocument();
  });

  it('renders a Demon favorite-emotion preference with no available status choices', async () => {
    const state = gameWithCharacter('Vera');
    state.character!.raceId = 'demon';
    const content = loadOfficialContent();
    for (const [id, effect] of content.effects) {
      const statusPayload = effect.payload as unknown as {
        system: string;
        mechanics?: { tags?: unknown[] };
      };
      if (
        statusPayload.system === 'status-effect' &&
        statusPayload.mechanics?.tags?.includes('mental-negative')
      ) {
        content.effects.delete(id);
      }
    }
    await mountApp({ state, content });
    tab('Personagem');

    const preference = screen.getByRole('group', { name: 'Emoção favorita' });
    expect(within(preference).getByRole('button', { name: 'Nenhuma' })).toBeInTheDocument();
    expect(within(preference).getAllByRole('button')).toHaveLength(1);
  });

  it('opens the Dragonborn derived-technique builder with nodes for the selected element', async () => {
    const state = gameWithCharacter('Saphira');
    state.character!.raceId = 'dragonborn';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const createTechnique = screen.getByRole('button', { name: 'Criar técnica derivada' });
    expect(createTechnique).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Fogo' }));
    await waitFor(() => expect(createTechnique).toBeEnabled());
    fireEvent.click(createTechnique);

    await waitFor(() => {
      expect(repository.state?.character?.nodeLibrary?.unlockedNodeIds).toEqual(
        expect.arrayContaining([
          'core:source-caster',
          'core:type-fire',
          'core:form-weapon-strike',
          'core:effect-damage',
        ]),
      );
      expect(screen.getByRole('tab', { name: 'Construções' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
    expect(screen.getByText('Editor universal de nós')).toBeInTheDocument();
  });

  it('explains the Nephalem tragedy spread on the character sheet', async () => {
    const state = gameWithCharacter('Aster');
    state.character!.raceId = 'nephalem';
    await mountApp({ state, content: loadOfficialContent() });

    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Nephalem' })).toBeInTheDocument();
    expect(
      screen.getByText(
        /debuffs recebidos duram o dobro e se espalham para entidades vivas adjacentes/,
      ),
    ).toBeInTheDocument();
  });

  it('shows the active Nephalem conviction and automatic gravity field on the character sheet', async () => {
    const state = gameWithCharacter('Aster');
    state.character!.raceId = 'nephalem';
    state.character!.extensions.persistentCombatEffects = [
      {
        id: 'race:nephalem-conviction',
        category: 'buff',
        potency: 2,
        counter: 0,
        persistent: true,
        sourcePotencies: { [`player:${state.character!.id}`]: 2 },
      },
    ];
    await mountApp({ state, content: loadOfficialContent() });

    tab('Personagem');

    expect(
      screen.getByText(/convicção acumulada por vitórias amplia sua força/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Síndrome da Oni-potência:/)).toBeInTheDocument();
    expect(screen.getByText('Convicção Nephalem').closest('li')).toHaveTextContent(
      `Potência 2 · permanente · Fontes: ${state.character!.name}`,
    );
  });

  it('lets a Nephalem confirm a persistent wish by sacrificing a valuable item and wing', async () => {
    const state = gameWithCharacter('Wishbound Nephalem');
    state.character!.raceId = 'nephalem';
    state.character!.inventory['alchemical-implant-01'] = 1;
    const { repository } = await mountApp({
      state,
      content: loadOfficialContent(),
      clock: () => 1_000,
    });

    tab('Personagem');
    const wishPanel = screen
      .getByRole('heading', { name: 'Anjo Caído — desejos' })
      .closest('section')!;
    expect(wishPanel).toHaveTextContent('Asas sacrificadas: 0/4');
    fireEvent.click(screen.getByRole('button', { name: 'Desejo: Aumento de Ataque' }));
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Sacrificar objeto: Dispositivo alquímico — Braço Mecânico',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preparar desejo' }));
    expect(screen.getByRole('group', { name: 'Confirmar desejo' })).toHaveTextContent(
      /uma asa por Aumento de Ataque permanente/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar desejo' }));

    await waitFor(() => {
      expect(repository.state?.character?.inventory['alchemical-implant-01']).toBeUndefined();
      expect(repository.state?.character?.extensions.persistentCombatEffects).toContainEqual(
        expect.objectContaining({ id: 'core:attack-increase', persistent: true }),
      );
    });
    expect(wishPanel).toHaveTextContent('Asas sacrificadas: 1/4');
    expect(wishPanel).toHaveTextContent(
      /Aumento de Ataque · custo: Dispositivo alquímico — Braço Mecânico/,
    );
  });

  it('shows offline vampire hunger and lets the player feed to restore racial powers', async () => {
    const state = gameWithCharacter('Thirsty Vampire');
    const now = 4 * 86_400_000 + 1_000;
    state.character!.raceId = 'vampire';
    state.character!.inventory['blood-vial'] = 1;
    state.character!.extensions.racialNeeds = {
      blood: { fedAt: 1_000, observedAt: 1_000, missedIntervals: 0 },
    };
    const { repository } = await mountApp({ state, clock: () => now });

    tab('Personagem');
    await waitFor(() =>
      expect(screen.getByText(/4 períodos de 1 dia sem alimento/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/1\/7 poderes suprimidos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar Frasco de sangue' }));
    await waitFor(() => expect(repository.state?.character?.inventory['blood-vial']).toBe(0));

    fireEvent.click(screen.getByRole('tab', { name: 'Visão geral' }));
    await waitFor(() =>
      expect(screen.getByText(/0 períodos de 1 dia sem alimento/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/0\/7 poderes suprimidos/)).toBeInTheDocument();
  });

  it('shows Oni hunger and clears persistent Painful Wounds when human meat is consumed', async () => {
    const state = gameWithCharacter('Hungry Oni');
    const week = 7 * 86_400_000;
    state.character!.raceId = 'oni';
    state.character!.inventory['human-meat'] = 1;
    state.character!.extensions.racialNeeds = {
      'human-flesh': { fedAt: 1_000, observedAt: 1_000, missedIntervals: 0 },
    };
    const { repository } = await mountApp({ state, clock: () => 1_000 + week });

    tab('Personagem');
    await waitFor(() =>
      expect(screen.getByText(/1 período de 7 dias sem alimento/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/penalidade ativa: Feridas Dolorosas, Potência 1/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar Carne humana' }));
    await waitFor(() => expect(repository.state?.character?.inventory['human-meat']).toBe(0));

    fireEvent.click(screen.getByRole('tab', { name: 'Visão geral' }));
    await waitFor(() =>
      expect(screen.getByText(/0 períodos de 7 dias sem alimento/)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/após 1 período, aplica Feridas Dolorosas Potência 1/),
    ).toBeInTheDocument();
  });

  it('shows configurable hunger thresholds and fallbacks for modded need status labels', async () => {
    const state = gameWithCharacter('Modded Oni Need');
    const week = 7 * 86_400_000;
    state.character!.raceId = 'oni';
    state.character!.inventory['human-meat'] = 1;
    state.character!.extensions.racialNeeds = {
      'human-flesh': { fedAt: 1_000, observedAt: 1_000, missedIntervals: 0 },
    };
    const content = loadOfficialContent();
    const oni = content.races.get('oni')!;
    const need = oni.racialMechanics!.needs.find(({ id }) => id === 'human-flesh')!;
    const penaltyEffect = {
      id: 'core:painful-wounds',
      category: 'debuff',
      counter: 0,
      persistent: true,
    } as NonNullable<typeof need.penaltyEffect>;
    content.races.set('oni', {
      ...oni,
      racialMechanics: {
        ...oni.racialMechanics!,
        needs: oni.racialMechanics!.needs.map((entry) =>
          entry.id === need.id ? { ...entry, graceIntervals: 1, penaltyEffect } : entry,
        ),
      },
    });
    content.effects.delete('core:painful-wounds');
    const { repository } = await mountApp({ state, clock: () => 1_000 + 2 * week, content });

    tab('Personagem');
    await waitFor(() =>
      expect(screen.getByText(/2 períodos de 7 dias sem alimento/)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/penalidade ativa: core:painful-wounds, Potência 1/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar Carne humana' }));
    await waitFor(() => expect(repository.state?.character?.inventory['human-meat']).toBe(0));
    fireEvent.click(screen.getByRole('tab', { name: 'Visão geral' }));
    await waitFor(() =>
      expect(screen.getByText(/0 períodos de 7 dias sem alimento/)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/após 2 períodos, aplica core:painful-wounds Potência 1/),
    ).toBeInTheDocument();
  });

  it('shows the configured racial need id when its optional item definition is unavailable', async () => {
    const state = gameWithCharacter('Legacy vampire need');
    state.character!.raceId = 'vampire';
    const content = loadOfficialContent();
    const vampire = content.races.get('vampire')!;
    content.races.set('vampire', {
      ...vampire,
      racialMechanics: {
        ...vampire.racialMechanics!,
        needs: vampire.racialMechanics!.needs.map((need) => ({
          ...need,
          itemId: 'legacy:blood',
        })),
      },
    });
    await mountApp({ state, content, clock: () => 1_000 });

    tab('Personagem');

    expect(screen.getByText(/legacy:blood:/)).toBeInTheDocument();
  });

  it('disables a racial need consumable when the character has no matching need', async () => {
    const state = gameWithCharacter('Human cannot feed');
    state.character!.inventory['blood-vial'] = 1;
    await mountApp({ state });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));

    expect(screen.getByRole('button', { name: 'Usar Frasco de sangue' })).toBeDisabled();
  });

  it('shows Kitsune traits and locks Kurama choices until their real unlock levels', async () => {
    const state = gameWithCharacter('Kitsune');
    state.character!.raceId = 'kitsune';
    state.character!.level = 799;
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Características mecânicas' })).toBeInTheDocument();
    expect(
      screen.getByText(/Kage usa ilusões, encantamentos, engano social e teleporte/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Técnicas raciais automáticas' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Fogo-fátuo da Sétima Cauda/).closest('li')).toHaveTextContent(
      'disponível',
    );
    expect(
      screen.getByText(
        /concede seis turnos adicionais e prioriza alvos sob Charme, Confusão ou Terror/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Esfera Elemental da Nona Cauda/).closest('li')).toHaveTextContent(
      'desbloqueia no nível 800',
    );
    expect(screen.getByRole('button', { name: 'Fogo' })).toBeDisabled();
    expect(screen.getByRole('spinbutton', { name: 'Tamanho da Esfera Elemental' })).toBeDisabled();

    cleanup();
    const unlocked = gameWithCharacter('Kitsune ascendente');
    unlocked.character!.raceId = 'kitsune';
    unlocked.character!.level = 800;
    const { repository } = await mountApp({ state: unlocked, content: loadOfficialContent() });
    tab('Personagem');
    expect(screen.getByRole('button', { name: 'Fogo' })).toBeEnabled();
    const sphereHeight = screen.getByRole('spinbutton', {
      name: 'Tamanho da Esfera Elemental',
    });
    expect(sphereHeight).toBeEnabled();
    fireEvent.change(sphereHeight, { target: { value: '' } });
    expect(repository.state?.character?.extensions.racialSummonSizes).toBeUndefined();
    fireEvent.change(sphereHeight, { target: { value: '0' } });
    expect(repository.state?.character?.extensions.racialSummonSizes).toBeUndefined();
    fireEvent.change(sphereHeight, { target: { value: '4.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Água' }));
    await waitFor(() => {
      expect(repository.state?.character?.racialElement).toBe('water');
      expect(repository.state?.character?.extensions.racialSummonSizes).toEqual({
        'kitsune:kurama-sphere-size': 4.5,
      });
    });

    cleanup();
    const prodigy = gameWithCharacter('Kitsune prodígio');
    prodigy.character!.raceId = 'kitsune';
    prodigy.character!.level = 400;
    prodigy.character!.prodigy = { archetype: 'intellectual', unlockedAtLevel: 20 };
    const { repository: prodigyRepository } = await mountApp({
      state: prodigy,
      content: loadOfficialContent(),
    });
    tab('Personagem');
    expect(screen.getByRole('button', { name: 'Água' })).toBeEnabled();
    expect(screen.getByRole('spinbutton', { name: 'Tamanho da Esfera Elemental' })).toBeEnabled();
    expect(screen.getByText(/Esfera Elemental da Nona Cauda/).closest('li')).toHaveTextContent(
      'disponível no combate automático',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Água' }));
    await waitFor(() => expect(prodigyRepository.state?.character?.racialElement).toBe('water'));
  });

  it('keeps a racial summon size control available when its action has no level gate', async () => {
    const state = gameWithCharacter('Kitsune without level gate');
    state.character!.raceId = 'kitsune';
    state.character!.level = 1;
    const content = loadOfficialContent();
    const race = content.races.get('kitsune')!;
    content.races.set('kitsune', {
      ...race,
      combatActions: race.combatActions?.map((action) => {
        if (action.id !== 'race:kitsune-kurama-sphere') return action;
        const unlockedAction = { ...action };
        delete unlockedAction.requiredLevel;
        return unlockedAction;
      }),
    });
    await mountApp({ state, content });
    tab('Personagem');

    expect(screen.getByRole('spinbutton', { name: 'Tamanho da Esfera Elemental' })).toBeEnabled();
  });

  it('marks Kitsune global teleport destinations with a mask and shows cooldowns', async () => {
    const content = loadOfficialContent();
    const race = content.races.get('kitsune')!;
    const config = race.racialMechanics!.globalTeleport!;
    const region = content.regions.get('xochitlan')!;
    const name = `Marcar destino: ${region.name}`;

    const belowLevel = gameWithCharacter('Kitsune before third tail');
    belowLevel.character!.raceId = 'kitsune';
    belowLevel.character!.level = config.requiredLevel - 1;
    belowLevel.character!.inventory[config.maskItemId] = 1;
    await mountApp({ state: belowLevel, content, clock: () => 100_000 });
    tab('Personagem');
    expect(screen.getByRole('button', { name })).toBeDisabled();

    cleanup();
    const noMask = gameWithCharacter('Kitsune without a mask');
    noMask.character!.raceId = 'kitsune';
    noMask.character!.level = config.requiredLevel;
    await mountApp({ state: noMask, content, clock: () => 100_000 });
    tab('Personagem');
    expect(screen.getByRole('button', { name })).toBeDisabled();

    cleanup();
    const ready = gameWithCharacter('Kitsune marks a destination');
    ready.character!.raceId = 'kitsune';
    ready.character!.level = config.requiredLevel;
    ready.character!.inventory[config.maskItemId] = 2;
    const { repository } = await mountApp({ state: ready, content, clock: () => 100_000 });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => {
      expect(repository.state?.character?.inventory[config.maskItemId]).toBe(1);
      expect(repository.state?.character?.extensions.racialTeleportMasks).toContain(region.id);
    });
    expect(
      screen.getByText(/Destino marcado; máscara será consumida no combate/),
    ).toBeInTheDocument();

    cleanup();
    const cooling = gameWithCharacter('Kitsune destination cooldown');
    cooling.character!.raceId = 'kitsune';
    cooling.character!.level = config.requiredLevel;
    cooling.character!.extensions.racialTeleportMaskCooldowns = { [region.id]: 200_000 };
    await mountApp({ state: cooling, content, clock: () => 100_000 });
    tab('Personagem');
    expect(screen.getByText(/Destino indisponível até/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('shows the Fairy spell family and persists its selected element on the character sheet', async () => {
    const state = gameWithCharacter('Fada elemental');
    state.character!.raceId = 'fairy';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Fada' })).toBeInTheDocument();
    expect(screen.getByText(/Magias do elemento escolhido e suas vertentes/)).toBeInTheDocument();
    expect(screen.getByText(/Aumento de Ataque 3\/1 quando o ambiente/)).toBeInTheDocument();
    expect(screen.getAllByText(/Confusão 12\/1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Frágil 7\/3/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Tipagem: Ruptura/).closest('li')).toHaveTextContent('exige 8 Cargas');
    fireEvent.click(screen.getByRole('button', { name: 'Fogo' }));
    await waitFor(() => expect(repository.state?.character?.racialElement).toBe('fire'));
    expect(screen.getByRole('button', { name: 'Fogo' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('limits Mana Dragon breath choices to owned affinities and fixes the non-Mana choice', async () => {
    const manaState = gameWithCharacter('Dragão de Mana');
    manaState.character!.raceId = 'dragon';
    manaState.character!.energy = {
      affinity: 'mana',
      affinities: ['fire', 'water'],
      reserves: { mana: 100 },
    };
    const { repository: manaRepository } = await mountApp({
      state: manaState,
      content: loadOfficialContent(),
    });
    tab('Personagem');

    const manaPicker = within(screen.getByRole('group', { name: 'Elemento racial' }));
    expect(manaPicker.getByRole('button', { name: 'Fogo' })).toBeEnabled();
    expect(manaPicker.getByRole('button', { name: 'Água' })).toBeEnabled();
    expect(manaPicker.queryByRole('button', { name: 'Terra' })).not.toBeInTheDocument();
    expect(screen.getByText(/Consome 5 Cargas/)).toBeInTheDocument();
    fireEvent.click(manaPicker.getByRole('button', { name: 'Água' }));
    await waitFor(() => expect(manaRepository.state?.character?.racialElement).toBe('water'));

    cleanup();
    const physicalState = gameWithCharacter('Dragão sem Mana');
    physicalState.character!.raceId = 'dragon';
    const { repository: physicalRepository } = await mountApp({
      state: physicalState,
      content: loadOfficialContent(),
    });
    tab('Personagem');
    const physicalPicker = within(screen.getByRole('group', { name: 'Elemento racial' }));
    fireEvent.click(physicalPicker.getByRole('button', { name: 'Fogo' }));
    await waitFor(() => expect(physicalRepository.state?.character?.racialElement).toBe('fire'));
    expect(physicalPicker.getByRole('button', { name: 'Fogo' })).toBeDisabled();
    expect(physicalPicker.getByRole('button', { name: 'Água' })).toBeDisabled();
    expect(screen.getByText(/Sem Mana, essa escolha fica fixa/)).toBeInTheDocument();

    cleanup();
    const unselectedManaState = gameWithCharacter('Dragão sem afinidade selada');
    unselectedManaState.character!.raceId = 'dragon';
    unselectedManaState.character!.energy = {
      affinity: 'mana',
      affinities: [],
      reserves: { mana: 100 },
    };
    await mountApp({ state: unselectedManaState, content: loadOfficialContent() });
    tab('Personagem');
    const unselectedManaPicker = within(screen.getByRole('group', { name: 'Elemento racial' }));
    expect(unselectedManaPicker.queryByRole('button', { name: 'Fogo' })).not.toBeInTheDocument();
    expect(unselectedManaPicker.getByRole('status')).toHaveTextContent(/Selecione uma afinidade/);

    cleanup();
    const modContent = loadOfficialContent();
    const dragon = modContent.races.get('dragon')!;
    const modRace: RaceDefinition = {
      ...dragon,
      id: 'mod:element-path-instruction',
      name: 'Raça de afinidade declarativa',
      racialMechanics: {
        ...dragon.racialMechanics!,
        elementChoiceInstruction: undefined,
      },
    };
    modContent.races.set(modRace.id, modRace);
    const modState = gameWithCharacter('Raça de afinidade declarativa');
    modState.character!.raceId = modRace.id;
    modState.character!.energy = {
      affinity: 'mana',
      affinities: ['fire'],
      reserves: { mana: 100 },
    };
    await mountApp({ state: modState, content: modContent });
    tab('Personagem');
    expect(
      screen.getByText(/A escolha de elemento acompanha afinidades de mana/),
    ).toBeInTheDocument();
  });

  it('learns and persists a Mana spell through the Dragon library from the character sheet', async () => {
    const state = gameWithCharacter('Biblioteca viva');
    state.character!.raceId = 'dragon';
    state.character!.energy = {
      affinity: 'mana',
      affinities: ['fire'],
      reserves: { mana: 10_000 },
    };
    const { repository } = await mountApp({
      state,
      content: loadOfficialContent(),
      clock: () => Date.UTC(2026, 11, 7, 12),
    });
    tab('Personagem');

    const library = screen.getByRole('group', { name: 'Biblioteca Draconiana' });
    expect(within(library).getByRole('status')).toHaveTextContent('Selecione um elemento racial');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Elemento racial' })).getByRole('button', {
        name: 'Fogo',
      }),
    );
    await waitFor(() => expect(repository.state?.character?.racialElement).toBe('fire'));

    fireEvent.click(within(library).getByText(/Feitiços que podem ser aprendidos/));
    repository.failNext = true;
    fireEvent.click(within(library).getByRole('button', { name: 'Aprender Magma' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.'),
    );
    expect(repository.state?.character?.extensions.learnedEnergyTechniqueIds).toBeUndefined();
    fireEvent.click(within(library).getByRole('button', { name: 'Aprender Magma' }));
    await waitFor(() => {
      expect(repository.state?.character?.extensions.learnedEnergyTechniqueIds).toEqual([
        'mana:fire-advanced-magma',
      ]);
      expect(
        (
          repository.state?.character?.extensions.racialTechniqueLibraryUses as Record<
            string,
            { used: number }
          >
        )['race:dragon:draconic-library']?.used,
      ).toBe(1);
    });
    expect(within(library).getByText('Feitiços aprendidos por Biblioteca')).toBeVisible();
    expect(within(library).getByText('Magma')).toBeVisible();
  });

  it('shows Vampire hypnosis, illusions, and the level requirement on the race sheet', async () => {
    const state = gameWithCharacter('Vampire mesmerist');
    state.character!.raceId = 'vampire';
    state.character!.level = 49;
    state.character!.extensions.controlledEntities = [
      {
        id: 'subverted-npc',
        level: 3,
        name: 'Nocturno I',
        speciesId: 'vampire',
        tags: ['base:vampiric'],
        side: 'party',
        attributes: { vigor: 5, resistance: 5, speed: 5, dexterity: 5, precision: 5, strength: 5 },
        hp: { current: 20, maximum: 20 },
        tenacity: { current: 0, maximum: 0 },
        energy: {},
        equipment: [],
        actions: [],
        effects: [{ id: 'core:vampire-subverted', category: 'racial', persistent: true }],
        policy: { id: 'base:default', rules: [] },
        actionPriority: [],
        mitigation: { physical: 0, magical: 0 },
        position: { x: 0, y: 0 },
        state: 'alive',
        nextEventAt: 0,
      },
      {
        id: 'subverted-without-level',
        name: 'Sem nível',
        speciesId: 'vampire',
        tags: ['base:vampiric'],
        side: 'party',
        attributes: { vigor: 5, resistance: 5, speed: 5, dexterity: 5, precision: 5, strength: 5 },
        hp: { current: 20, maximum: 20 },
        tenacity: { current: 0, maximum: 0 },
        energy: {},
        equipment: [],
        actions: [],
        effects: [{ id: 'core:vampire-subverted', category: 'racial', persistent: true }],
        policy: { id: 'base:default', rules: [] },
        actionPriority: [],
        mitigation: { physical: 0, magical: 0 },
        position: { x: 0, y: 0 },
        state: 'alive',
        nextEventAt: 0,
      },
    ];
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByText(/Hipnose vampírica/).closest('li')).toHaveTextContent(
      'disponível no combate automático',
    );
    expect(screen.getByText(/Ilusão vampírica/).closest('li')).toHaveTextContent(
      'disponível no combate automático',
    );
    expect(screen.getByText(/Domínio mental/).closest('li')).toHaveTextContent(
      'disponível no combate automático',
    );
    expect(screen.getByText(/pelo menos 50 níveis abaixo/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Aliados — Vampiros subvertidos' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Nocturno I')).toBeInTheDocument();
    expect(screen.getByText(/nível 3/)).toBeInTheDocument();
    expect(screen.getByText('Sem nível').parentElement).not.toHaveTextContent(/· nível/);
  });

  it('shows automatic Ghost possession and its five-turn duration on the race sheet', async () => {
    const state = gameWithCharacter('Ghost controller');
    state.character!.raceId = 'ghost';
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByText(/Possessão espectral/).closest('li')).toHaveTextContent(
      'disponível no combate automático',
    );
    expect(
      screen
        .getAllByRole('listitem')
        .some(
          (item) =>
            item.textContent?.includes('Poltergeist: arremesso telecinético') &&
            item.textContent.includes('disponível no combate automático'),
        ),
    ).toBe(true);
    expect(
      screen
        .getAllByRole('listitem')
        .some((item) =>
          item.textContent?.includes('Possessão controla alvo debilitado por até cinco turnos'),
        ),
    ).toBe(true);
    expect(
      screen.getByText(/Equipamentos incompatíveis: corporeal-weapon, corporeal-armor/),
    ).toBeInTheDocument();
  });

  it('selects and persists the Ghost spiritual anchor region from the race sheet', async () => {
    const state = gameWithCharacter('Ghost anchor');
    state.character!.raceId = 'ghost';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const anchorPicker = screen.getByRole('group', { name: 'Vínculo espiritual' });
    expect(
      within(anchorPicker).getByText(/Rancor aplica Frágil Potência 4\/Duração 1/),
    ).toBeInTheDocument();
    const dross = within(anchorPicker).getByRole('button', { name: 'Dross' });
    fireEvent.click(dross);
    await waitFor(() => expect(repository.state?.character?.racialAnchorRegionId).toBe('dross'));
    expect(dross).toHaveAttribute('aria-pressed', 'true');
    expect(within(anchorPicker).getByText(/Vínculo escolhido: Dross/)).toBeInTheDocument();

    fireEvent.click(dross);
    await waitFor(() =>
      expect(repository.state?.character).not.toHaveProperty('racialAnchorRegionId'),
    );
  });

  it('shows the Doll puppeteering threshold and automatic toy control on the race sheet', async () => {
    const state = gameWithCharacter('Puppeteer');
    state.character!.raceId = 'doll';
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(
      screen
        .getAllByRole('listitem')
        .some(
          (item) =>
            item.textContent?.includes('Titeleiro: Brinquedo') &&
            item.textContent.includes('disponível no combate automático'),
        ),
    ).toBe(true);
    expect(
      screen
        .getAllByRole('listitem')
        .some((item) =>
          item.textContent?.includes('ao chegar a dez, o Boneco automatiza Brinquedo 1/3'),
        ),
    ).toBe(true);
    expect(
      screen
        .getAllByRole('listitem')
        .some(
          (item) =>
            item.textContent?.includes('Encanto Mágico: Temor') &&
            item.textContent.includes('exige 6 Cargas'),
        ),
    ).toBe(true);
    expect(
      screen
        .getAllByRole('listitem')
        .some(
          (item) =>
            item.textContent?.includes('Temor (Duração dobrada)') &&
            item.textContent.includes('exige 12 Cargas'),
        ),
    ).toBe(true);
  });

  it('shows Doll fatigue and offers its three-hour recovery session in the game interface', async () => {
    const state = gameWithCharacter('Resting Doll');
    state.character!.raceId = 'doll';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const restHeading = screen.getByRole('heading', { name: 'Repouso e desgaste' });
    const restPanel = restHeading.parentElement?.parentElement;
    expect(restHeading).toBeInTheDocument();
    expect(screen.getByText(/desgaste começa após 4 dias sem repouso/)).toBeInTheDocument();
    expect(restPanel?.textContent).toContain('Repouso do Boneco restaura o Boneco após 3 horas');

    tab('Atividades');
    fireEvent.click(screen.getByRole('button', { name: 'Descanso' }));
    expect(screen.getByRole('heading', { name: 'Repouso do Boneco' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: /Selecionar atividade/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Repouso do Boneco' }));
    expect((screen.getByLabelText('Duração em minutos') as HTMLInputElement).value).toBe('180');
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes' }));
    const duration = screen.getByLabelText('Duração em minutos') as HTMLInputElement;
    expect(duration.value).toBe('180');
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));

    await waitFor(() => expect(repository.state?.queue).toContain('generated-id'));
    expect(repository.state?.sessions.find(({ id }) => id === 'generated-id')?.durationMs).toBe(
      10_800_000,
    );
  });

  it('shows creator-only consciousness recovery after a Doll shuts down', async () => {
    const state = gameWithCharacter('Shutdown Doll');
    state.character!.raceId = 'doll';
    state.character!.extensions.dollConsciousnessShutdown = true;
    state.character!.extensions.combatHp = 0;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const shutdownMessage = screen.getByText(/Consciência desligada/);
    expect(shutdownMessage).toHaveTextContent('criador original');
    expect(shutdownMessage).toHaveTextContent('3 horas');
    fireEvent.click(screen.getByRole('button', { name: 'Solicitar restauração' }));
    expect(screen.getByRole('button', { name: 'Atividades' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(repository.state?.character?.extensions.dollConsciousnessShutdown).toBe(true);
  });

  it('falls back to the recovery activity ID when a modded catalog omits its name', async () => {
    const state = gameWithCharacter('Shutdown Doll with incomplete catalog');
    state.character!.raceId = 'doll';
    state.character!.extensions.dollConsciousnessShutdown = true;
    state.character!.extensions.combatHp = 0;
    const content = loadOfficialContent();
    content.activities.delete('activity:doll-rest');
    await mountApp({ state, content });
    tab('Personagem');

    expect(screen.getByText(/Consciência desligada/)).toHaveTextContent('activity:doll-rest');
  });

  it('shows the Doll heart transplant threshold and human-heart requirement', async () => {
    const state = gameWithCharacter('Waiting for a heart');
    state.character!.raceId = 'doll';
    state.character!.level = 101;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Transformações raciais' })).toBeInTheDocument();
    expect(screen.getByText(/Coração humano 0\/1/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Realizar transformação' }),
    ).not.toBeInTheDocument();
    expect(repository.state?.character?.extensions.racialTransitions).toBeUndefined();
  });

  it('falls back to the item ID when a modded catalog omits a transition item name', async () => {
    const state = gameWithCharacter('Missing item metadata');
    state.character!.raceId = 'doll';
    state.character!.level = 101;
    const content = loadOfficialContent();
    content.items.delete('human-heart');
    await mountApp({ state, content });
    tab('Personagem');

    expect(screen.getByText(/human-heart 0\/1/)).toBeInTheDocument();
  });

  it('lets an eligible Doll consume a human heart and shows the changed racial features', async () => {
    const state = gameWithCharacter('Heart transplant');
    state.character!.raceId = 'doll';
    state.character!.level = 101;
    state.character!.inventory['human-heart'] = 1;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.click(screen.getByRole('button', { name: 'Realizar transformação' }));

    await waitFor(() => {
      expect(repository.state?.character?.extensions.racialTransitions).toEqual({
        doll: ['heart-transplant'],
      });
    });
    expect(repository.state?.character?.inventory).not.toHaveProperty('human-heart');
    expect(screen.getByText(/Ser Artificial · inativa/)).toBeInTheDocument();
    expect(screen.getByText(/Sem Coração · inativa/)).toBeInTheDocument();
    expect(screen.getAllByText(/Desativada por Transplante de coração humano/)).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: 'Realizar transformação' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Imunidades de status' })).not.toBeInTheDocument();
  });

  it('explains pending and accumulated Doll fatigue from mod-declared data', async () => {
    const content = loadOfficialContent();
    const doll = content.races.get('doll')!;
    const restNeed = doll.racialMechanics!.restNeed!;
    const modRace: RaceDefinition = {
      ...doll,
      racialMechanics: {
        ...doll.racialMechanics!,
        restNeed: {
          ...restNeed,
          id: 'mod:rest-need',
          activityId: 'mod:rest-activity',
          penaltyEffects: [{ id: 'mod:fatigue', category: 'debuff', potency: 0, counter: 0 }],
        },
      },
    };
    content.races.set(modRace.id, modRace);
    const overdueAt = 5 * 86_400_000;
    const accumulated = gameWithCharacter('Fatigued Doll');
    accumulated.character!.raceId = 'doll';
    accumulated.character!.extensions = {
      ...accumulated.character!.extensions,
      racialRestNeeds: {
        'mod:rest-need': { restedAt: 0, observedAt: overdueAt, combatsSinceRest: 2 },
      },
    };
    await mountApp({ state: accumulated, content, clock: () => overdueAt });
    tab('Personagem');
    expect(
      screen.getByText(/Desgaste acumulado para o próximo combate: mod:fatigue 3\/1/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/mod:rest-activity restaura o Boneco após 3 horas/),
    ).toBeInTheDocument();

    cleanup();
    const pending = gameWithCharacter('Resting Doll');
    pending.character!.raceId = 'doll';
    pending.character!.extensions = {
      ...pending.character!.extensions,
      racialRestNeeds: {
        'mod:rest-need': { restedAt: 0, observedAt: overdueAt, combatsSinceRest: 0 },
      },
    };
    await mountApp({ state: pending, content, clock: () => overdueAt });
    tab('Personagem');
    const pendingPanel = screen.getByRole('heading', { name: 'Repouso e desgaste' }).parentElement
      ?.parentElement;
    expect(pendingPanel?.textContent).toContain(
      'O próximo combate acrescenta o primeiro estágio de desgaste.',
    );
  });

  it('explains that Doll rest tracking starts after a legacy content mismatch is reconciled', async () => {
    const content = loadOfficialContent();
    const doll = content.races.get('doll')!;
    content.races.set('doll', { ...doll, id: 'mod:miskeyed-doll' });
    const state = gameWithCharacter('Legacy Doll');
    state.character!.raceId = 'doll';
    await mountApp({ state, content });
    tab('Personagem');

    const restHeading = screen.getByRole('heading', { name: 'Repouso e desgaste' });
    const restPanel = restHeading.parentElement?.parentElement;
    expect(restPanel?.textContent).toContain(
      'O acompanhamento do desgaste começará na próxima atualização do jogo.',
    );
  });

  it('lets the player prioritize Doll enchantments and saves the order for combat', async () => {
    const state = gameWithCharacter('Enchanter');
    state.character!.raceId = 'doll';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const list = screen.getByRole('list', { name: 'Prioridade das técnicas raciais' });
    const initialItems = Array.from(list.querySelectorAll('li'));
    const durationIndex = initialItems.findIndex((item) =>
      item.textContent?.includes('Encanto Mágico: Temor (Duração dobrada)'),
    );
    expect(durationIndex).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Mover Encanto Mágico: Temor (Duração dobrada) para cima',
      }),
    );

    await waitFor(() => {
      const items = Array.from(list.querySelectorAll('li'));
      expect(items[durationIndex - 1]?.textContent).toContain(
        'Encanto Mágico: Temor (Duração dobrada)',
      );
      expect(repository.state?.character?.extensions.racialCombatActionPriority).toEqual(
        expect.objectContaining({
          doll: expect.arrayContaining(['race:doll-enchantment-terror-duration-12']),
        }),
      );
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Mover Encanto Mágico: Temor (Duração dobrada) para baixo',
      }),
    );
    await waitFor(() => {
      const items = Array.from(list.querySelectorAll('li'));
      expect(items[durationIndex]?.textContent).toContain(
        'Encanto Mágico: Temor (Duração dobrada)',
      );
      expect(repository.state?.character?.extensions.racialCombatActionPriority).toEqual(
        expect.objectContaining({
          doll: expect.arrayContaining(['race:doll-enchantment-terror-duration-12']),
        }),
      );
    });
  });

  it('shows racial and energy fallbacks for legacy identifiers and missing reserves', async () => {
    const official = loadOfficialContent();
    const state = gameWithCharacter('Legacy Vampire');
    state.character!.raceId = 'vampire';
    state.character!.racialForm = 'bat';
    state.character!.level = 100;
    state.character!.energy.affinity = 'aura';
    state.character!.energy.reserves = {};
    state.character!.energy.auraFeats = {};
    delete state.character!.attributes.energetic.chi;
    const vampire = official.races.get('vampire')!;
    const alteredRace = {
      ...vampire,
      racialMechanics: {
        ...vampire.racialMechanics!,
        statusImmunities: ['mod:unknown-immunity'],
        forbiddenEquipmentProperties: ['metallic-armor'],
        permanentEffectMilestones: [
          {
            id: 'test:legacy-milestone',
            everyLevels: 100,
            effect: {
              id: 'mod:unknown-milestone-effect',
              category: 'buff',
              potency: 1,
              counter: 0,
            },
          },
        ],
        forms: vampire.racialMechanics!.forms.map((form) =>
          form.id === 'bat'
            ? {
                ...form,
                effects: [
                  {
                    id: 'mod:unknown-form-effect',
                    category: 'buff',
                    potency: 1,
                    counter: 1,
                  },
                ],
              }
            : form,
        ),
      },
    } as unknown as RaceDefinition;
    const aura = official.energies.get('energy:aura')!;
    const auraWithoutRealms = { ...aura, realms: [] } as unknown as EnergyDefinition;
    const customContent = {
      ...official,
      races: new Map(official.races).set('vampire', alteredRace),
      energies: new Map(official.energies).set('energy:aura', auraWithoutRealms),
    };
    await mountApp({ state, content: customContent });
    tab('Personagem');

    expect(screen.getByText('mod:unknown-immunity')).toBeInTheDocument();
    expect(screen.getByText(/Equipamentos incompatíveis: metallic-armor/)).toBeInTheDocument();
    expect(screen.getByText(/Ativa: Morcego/)).toBeInTheDocument();
    expect(screen.getByText(/mod:unknown-form-effect/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Benefício racial nível 100' })).toHaveTextContent(
      'mod:unknown-milestone-effect',
    );
    expect(screen.getByText(/Reino:/)).toHaveTextContent('Iniciado');
    expect(screen.getByText(/Reino:/)).toHaveTextContent('Chi: 0');

    cleanup();
    const manaState = gameWithCharacter('Legacy Mana');
    manaState.character!.energy.affinity = 'mana';
    manaState.character!.energy.affinities = ['legacy-affinity'];
    manaState.character!.energy.reserves = {};
    const mana = official.energies.get('energy:mana')!;
    const firstTechnique = mana.techniques && mana.techniques[0];
    if (!firstTechnique) throw new Error('Expected a Mana technique in official content.');
    const costlessMana = {
      ...mana,
      techniques: [
        {
          ...firstTechnique,
          requiredAffinities: [],
          action: { ...firstTechnique.action, cost: undefined },
        },
      ],
    } as unknown as EnergyDefinition;
    const manaContent = {
      ...official,
      energies: new Map(official.energies).set('energy:mana', costlessMana),
    };
    await mountApp({ state: manaState, content: manaContent });
    tab('Personagem');

    expect(screen.getByText(/legacy-affinity: 0 \/ 300 de maestria/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Técnicas automáticas:/));
    expect(screen.getByText(firstTechnique.action.name)).toBeInTheDocument();
    expect(screen.getByText(/Desbloqueada · usada automaticamente em combate/)).toBeInTheDocument();
  });

  it('lets Warforged assign each unlocked attribute milestone from the racial sheet', async () => {
    const state = gameWithCharacter('Tess');
    state.character!.raceId = 'warforged';
    state.character!.level = 200;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const unlocked = screen.getByRole('group', { name: 'Marco racial nível 200' });
    const locked = screen.getByRole('group', { name: 'Marco racial nível 400' });
    expect(screen.getByRole('group', { name: 'Benefício racial nível 100' })).toHaveTextContent(
      'Ativo: Potência 1 permanente.',
    );
    expect(screen.getByRole('group', { name: 'Benefício racial nível 300' })).toHaveTextContent(
      'Desbloqueia no nível 300',
    );
    expect(within(unlocked).getByRole('button', { name: 'Vigor' })).toBeEnabled();
    expect(within(locked).getByRole('button', { name: 'Vigor' })).toBeDisabled();
    fireEvent.click(within(unlocked).getByRole('button', { name: 'Vigor' }));

    await waitFor(() => {
      expect(
        repository.state?.character?.racialAttributeChoices?.['warforged:physical-evolution'],
      ).toEqual(['vigor']);
      expect(within(unlocked).getByRole('button', { name: 'Vigor' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
  });

  it('lets a Warforged choose and lock its initial body material', async () => {
    const state = gameWithCharacter('Cog');
    state.character!.raceId = 'warforged';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const silver = screen.getByRole('button', { name: 'Prata' });
    fireEvent.click(silver);

    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.material).toBe('silver'),
    );
    expect(screen.getByText('Esta escolha fica fixa após ser salva.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ouro' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Prata' })).toBeEnabled();
  });

  it('shows Intelligent Weapon Rigidity on the racial character sheet', async () => {
    const state = gameWithCharacter('Ariadne');
    state.character!.raceId = 'intelligent-weapon';
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('heading', { name: 'Desvantagens e vulnerabilidades' })).toBeVisible();
    const rigidityDescriptions = screen.getAllByText(
      'Rigidez dobra a Potência de Frágil, Ruptura e Fragmentação.',
    );
    expect(rigidityDescriptions).toHaveLength(2);
    rigidityDescriptions.forEach((description) => expect(description).toBeVisible());
    expect(screen.getByText(/O portador acumula Carga 1\/2 ao errar, ser evadido/)).toBeVisible();
  });

  it('lets an Intelligent Weapon select and persist an NPC carrier', async () => {
    const state = gameWithCharacter('Ariadne');
    state.character!.raceId = 'intelligent-weapon';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.click(screen.getByRole('button', { name: 'Soldado da Vanguarda' }));

    await waitFor(() => {
      expect(repository.state?.character?.racialPreferences?.carrier).toBe('core:p4-vaeloria-2');
      expect(repository.state?.character?.extensions.controlledEntities).toContainEqual(
        expect.objectContaining({
          name: 'Soldado da Vanguarda',
          speciesId: 'core:p4-vaeloria-2',
          side: 'party',
        }),
      );
    });
  });

  it('shows an active Warforged shutdown and its remaining duration on the character sheet', async () => {
    const state = gameWithCharacter('Aegis');
    state.character!.raceId = 'warforged';
    state.character!.extensions.warforgedShutdownUntilMs = 3_700_000;
    await mountApp({ state, clock: () => 100_000 });
    tab('Personagem');

    expect(
      screen.getByRole('status', { name: 'Kernel Panic / Thermal Throttling' }),
    ).toHaveTextContent('Tempo restante: 1 h 0 min.');
  });

  it('renders Mana affinities, seals the selection, and exposes learned techniques and reserves', async () => {
    const state = gameWithCharacter('Mira');
    state.character!.energy.affinity = 'mana';
    state.character!.energy.affinities = ['fire'];
    state.character!.energy.mastery = { 'mana:fire': 300 };
    delete state.character!.energy.reserves.mana;
    state.character!.attributes.energetic.mana = 25;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const fire = screen.getByRole('button', { name: 'Fogo' });
    expect(fire).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Fogo: 300 / 300 de maestria')).toBeInTheDocument();
    const techniques = screen.getByText(/Técnicas automáticas:/);
    fireEvent.click(techniques);
    expect(
      screen.getAllByText(/Desbloqueada · usada automaticamente em combate/).length,
    ).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Água' }));
    fireEvent.click(screen.getByRole('button', { name: 'Selar afinidades escolhidas' }));
    await waitFor(() =>
      expect(repository.state?.character?.extensions.manaAffinitiesLocked).toBe(true),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Esta escolha inicial é permanente');
    expect(screen.getByRole('button', { name: 'Fogo' })).toBeDisabled();
    expect(screen.getByText('250')).toBeInTheDocument();
  });

  it('shows Prodigy-reduced level requirements for available energy techniques', async () => {
    const state = gameWithCharacter('Lia');
    state.character!.level = 20;
    state.character!.prodigy = { archetype: 'intellectual', unlockedAtLevel: 20 };
    state.character!.energy.affinity = 'mana';
    state.character!.energy.affinities = ['fire'];
    const content = loadOfficialContent();
    const mana = content.energies.get('energy:mana')!;
    const fireBasic = mana.techniques!.find(({ id }) => id === 'mana:fire-basic')!;
    content.energies.set('energy:mana', {
      ...mana,
      techniques: [
        {
          ...fireBasic,
          action: { ...fireBasic.action, requiredLevel: 40 },
        },
      ],
    });
    await mountApp({ state, content });
    tab('Personagem');

    fireEvent.click(screen.getByText(/Técnicas automáticas:/));

    expect(screen.getByText(/Nível exigido: 20/)).toBeInTheDocument();
    expect(screen.getByText(/Desbloqueada · usada automaticamente em combate/)).toBeInTheDocument();
  });

  it('lets an unawakened character choose an energy path from the game interface', async () => {
    const state = gameWithCharacter('Sol');
    state.character!.energy.affinity = 'unawakened';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.click(screen.getByRole('button', { name: 'Mana' }));
    await waitFor(() => expect(repository.state?.character?.energy.affinity).toBe('mana'));
    await waitFor(() =>
      expect(screen.getByRole('group', { name: 'Afinidades de Mana' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Mana' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Progressão de Mana' })).toBeInTheDocument();
    expect(screen.getByText('Combinações elementais')).toBeInTheDocument();
    expect(screen.getByText('Evoluções despertas')).toBeInTheDocument();
  });

  it('shows Aura cultivation and unlocks Superego only after its Chi and combat feats', async () => {
    const blocked = gameWithCharacter('Kael');
    blocked.character!.energy.affinity = 'aura';
    blocked.character!.attributes.energetic.chi = 49_999;
    const auraContent = loadOfficialContent();
    await mountApp({ state: blocked, content: auraContent });
    tab('Personagem');
    expect(screen.getByText(/Reino:/)).toHaveTextContent('Sábio');
    expect(screen.getByText(/Coleta de Aura ×2/)).toBeInTheDocument();
    expect(screen.getByText(/Sentido de Aura ativo/)).toBeInTheDocument();
    expect(screen.getByText(/Sentido de Aura ativo/)).toHaveTextContent(
      'detecta todas as energias exceto Nulo e estima a força dos adversários',
    );
    expect(screen.getByText(/Próximo reino: Iluminado/)).toHaveTextContent('Falta 1 Chi');
    expect(screen.getByText(/Fortalecimento controlado ×2/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Despertar Superego/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Defensivo' }));

    cleanup();
    const missingDuelCount = gameWithCharacter('Nilo');
    missingDuelCount.character!.energy.affinity = 'aura';
    missingDuelCount.character!.energy.auraFeats = {
      illuminatedVictory: true,
      strongerManaVictory: true,
    };
    missingDuelCount.character!.attributes.energetic.chi = 50_000;
    await mountApp({ state: missingDuelCount, content: auraContent });
    tab('Personagem');
    expect(screen.getByText(/Fortalecimento controlado ×2 ativo/)).toBeInTheDocument();
    expect(screen.getByText(/Superego habilitado após três feitos/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Despertar Superego/ })).toBeDisabled();

    cleanup();
    const ready = gameWithCharacter('Rin');
    ready.character!.energy.affinity = 'aura';
    ready.character!.energy.auraFeats = {
      illuminatedVictory: true,
      egoDuels: 21,
      strongerManaVictory: true,
    };
    ready.character!.attributes.energetic.chi = 100_000;
    delete ready.character!.energy.reserves.aura;
    const { repository } = await mountApp({ state: ready, content: auraContent });
    tab('Personagem');
    const unlock = screen.getByRole('button', { name: /Despertar Superego/ });
    expect(unlock).toBeEnabled();
    fireEvent.click(unlock);
    await waitFor(() => expect(repository.state?.character?.energy.auraSuperego).toBe(true));
    expect(screen.getByRole('status')).toHaveTextContent('Superego desperto');
    expect(screen.getByText('Igual aos Céus')).toBeInTheDocument();
    expect(
      screen.getByText(/Sexto sentido ativo: reage automaticamente a ataques de pontos cegos/),
    ).toBeInTheDocument();
    const concealAura = screen.getByRole('button', { name: 'Ocultar densidade de Aura' });
    expect(concealAura).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(concealAura);
    await waitFor(() =>
      expect(repository.state?.character?.energy.auraDensityConcealed).toBe(true),
    );
    expect(
      await screen.findByRole('button', { name: 'Revelar densidade de Aura' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/parece um usuário iniciante de Aura/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revelar densidade de Aura' }));
    await waitFor(() =>
      expect(repository.state?.character?.energy.auraDensityConcealed).toBe(false),
    );
    expect(
      await screen.findByRole('button', { name: 'Ocultar densidade de Aura' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/Armazenamento externo: \+10 Aura\/min/)).toBeInTheDocument();
    expect(screen.getByText(/Todos os reinos de Aura alcançados/)).toBeInTheDocument();
    expect(screen.getByText(/Técnicas automáticas:/)).toBeInTheDocument();
  });

  it('lets the player compose and persist a personal Aura Ego with a live status effect', async () => {
    const state = gameWithCharacter('Ari');
    state.character!.energy.affinity = 'aura';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    fireEvent.change(screen.getByLabelText('Nome do Ego'), {
      target: { value: 'Laço da Aurora' },
    });
    fireEvent.change(screen.getByLabelText('Manifestação do Ego'), {
      target: { value: 'Prende a intenção hostil em fios luminosos.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Controlador' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar efeito' }));
    fireEvent.click(screen.getByLabelText('Status do Ego 1'));
    fireEvent.change(screen.getByLabelText('Buscar status do Ego 1'), {
      target: { value: 'Veneno' },
    });
    fireEvent.click(screen.getByRole('option', { name: 'Veneno' }));
    fireEvent.change(screen.getByLabelText('Potência do status 1'), {
      target: { value: '4' },
    });
    fireEvent.change(screen.getByLabelText('Duração do status 1'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Ego' }));

    await waitFor(() =>
      expect(repository.state?.character?.energy.auraEgo).toEqual({
        name: 'Laço da Aurora',
        description: 'Prende a intenção hostil em fios luminosos.',
        effects: [{ id: 'core:poison', category: 'dot', potency: 4, counter: 6 }],
      }),
    );
    expect(repository.state?.character?.energy.auraEgoStyle).toBe('controller');
  });

  it('shows the next Aura realm threshold and its newly earned benefits', async () => {
    const state = gameWithCharacter('Praticante');
    state.character!.energy.affinity = 'aura';
    state.character!.attributes.energetic.chi = 15_000;
    await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByText(/Reino:/)).toHaveTextContent('Devoto');
    expect(screen.getByText(/Próximo reino: Sábio/)).toHaveTextContent('Faltam 15.000 Chi');
    expect(screen.getByText(/Redução de dano físico 20%/)).toBeInTheDocument();
    expect(screen.getByText(/Densidade de Aura ×10/)).toBeInTheDocument();
    expect(screen.getByText(/Materialização de Aura/)).toBeInTheDocument();
  });

  it('shows a zero-chi perceived value for a modded Aura sixth-sense realm and a legacy save', async () => {
    const state = gameWithCharacter('Aura sem Chi salvo');
    state.character!.energy = {
      affinity: 'aura',
      reserves: {},
      auraDensityConcealed: true,
    };
    const moddedContent = loadOfficialContent();
    const aura = moddedContent.energies.get('energy:aura')!;
    moddedContent.energies.set('energy:aura', {
      ...aura,
      realms: aura.realms?.map((realm) => ({
        ...realm,
        minimumChi: 0,
        benefits: { ...realm.benefits, sixthSense: true, auraDensityMultiplier: 100 },
      })),
    });

    await mountApp({ state, content: moddedContent });
    tab('Personagem');

    expect(screen.getByText(/percebem cerca de 0 Chi/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revelar densidade de Aura' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('makes Celestial Restriction reachable and lets level twenty characters claim a Prodigy', async () => {
    const state = gameWithCharacter('Vale');
    state.character!.energy.affinity = 'unaffiliated';
    state.character!.level = 100;
    state.character!.extensions.attributePoints = 0;
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    expect(screen.getByRole('status')).toHaveTextContent('invisibilidade sem presença');
    expect(screen.getByRole('status')).toHaveTextContent('travessia de barreiras mágicas');
    expect(screen.getByRole('status')).toHaveTextContent('metade dos requisitos numéricos');
    expect(screen.getByRole('status')).toHaveTextContent('armas físicas, mecânicas ou passivas');

    fireEvent.click(screen.getByRole('button', { name: 'Despertar Restrição Celestial' }));
    await waitFor(() =>
      expect(repository.state?.character?.energy.unaffiliatedStage).toBe('celestial-restriction'),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Restrição Celestial ativa');
    expect(screen.getByRole('status')).toHaveTextContent('visão de usuários de Mana/Aura');
    expect(screen.getByRole('status')).toHaveTextContent(
      'imunidade a ilusão/subordinação/intimidação/sedução',
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Sede Assassina (+10% do maior atributo físico',
    );
    expect(screen.getByRole('status')).toHaveTextContent('invisibilidade sem presença');
    expect(screen.getByRole('status')).toHaveTextContent('travessia de barreiras mágicas');
    expect(screen.getByRole('status')).toHaveTextContent('metade dos requisitos numéricos');
    expect(screen.getByRole('status')).toHaveTextContent('Escolhidos pela Morte');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Prenúncio Celestial (evita um ataque surpresa por combate)',
    );
    expect(screen.queryByRole('button', { name: 'Despertar Restrição Celestial' })).toBeNull();

    cleanup();
    const prodigy = gameWithCharacter('Iris');
    prodigy.character!.level = 20;
    prodigy.character!.prodigy = undefined;
    const { repository: prodigyRepository } = await mountApp({
      state: prodigy,
      content: loadOfficialContent(),
    });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name: 'Emissor' }));
    await waitFor(() =>
      expect(prodigyRepository.state?.character?.prodigy?.archetype).toBe('emitter'),
    );
    expect(screen.getByText('custos de energia pela metade')).toBeInTheDocument();
    expect(screen.getByText(/não concede reação nem esquiva automática/)).toBeInTheDocument();
    expect(prodigyRepository.state?.character?.extensions.attributePoints).toBe(100);
  });

  it('keeps every main destination usable before a character is created', async () => {
    await mountApp({ state: createInitialGameState() });

    expect(screen.getByRole('heading', { name: 'Crie seu personagem' })).toBeInTheDocument();
    tab('Atividades');
    expect(
      await screen.findByRole('heading', { name: 'Atividades e sessões' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar sessão' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Mercado' }));
    expect(
      screen.getByText('Crie um personagem na tela Início para acessar os sistemas de personagem.'),
    ).toBeInTheDocument();

    tab('Combate');
    expect(
      await screen.findByRole('heading', { name: 'Combate e exploração' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Expedições' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Arena' }));
    expect(
      screen.getByText('Crie um personagem na tela Início para acessar os sistemas de personagem.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Bestiário' }));
    expect(screen.getByRole('heading', { name: 'Bestiário' })).toBeInTheDocument();

    tab('Missões');
    expect(screen.getByRole('heading', { name: 'Missões' })).toBeInTheDocument();
    tab('Personagem');
    expect(
      screen.getByText('Crie um personagem na tela Início para acessar os sistemas de personagem.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Navegação principal' })).toBeInTheDocument();
  });

  it('renders an icon fallback and the complete activity category set', async () => {
    const categorized = loadContentPacks([
      {
        manifest: { id: 'test.categories', name: 'Categories', version: '1.0.0' },
        records: [
          {
            id: 'item-only-reward',
            kind: 'reward',
            name: 'Reward',
            description: 'No experience.',
            experience: 0,
            items: [{ itemId: 'iron-ore', quantity: 1 }],
          },
          ...[
            ['training', 'training'],
            ['production', 'production'],
            ['profession', 'profession'],
            ['development', 'development'],
          ].map(([id, category]) => ({
            id: `${id}-activity`,
            kind: 'activity',
            name: `${id} activity`,
            description: 'Category coverage.',
            category,
            rewardId: 'item-only-reward',
          })),
        ],
      },
      testPack,
    ]);
    render(<Icon name="unknown-icon" />);
    const icon = document.querySelector<HTMLImageElement>('img.procedural-icon');
    expect(icon).toHaveAttribute('src', expect.stringContaining('data:image/svg+xml'));
    expect(decodeURIComponent(icon!.src.split(',')[1]!)).toContain('<polygon');
    cleanup();

    await mountApp({ state: gameWithCharacter(), content: categorized });
    categorized.items.delete('iron-ore');
    tab('Atividades');
    for (const [category, activity] of [
      ['Treinamentos', 'training activity'],
      ['Coleta', 'Mining'],
      ['Produção', 'production activity'],
      ['Profissões', 'profession activity'],
      ['Desenvolvimento de skills', 'development activity'],
    ]) {
      fireEvent.click(screen.getByRole('button', { name: category }));
      expect(screen.getByRole('heading', { name: activity })).toBeInTheDocument();
    }
    expect(screen.getByText('iron-ore ×1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Todas' }));
    expect(screen.getByRole('heading', { name: 'Foraging' })).toBeInTheDocument();
  });

  it('keeps unknown save references visible and handles empty content sections', async () => {
    const state = gameWithCharacter('Aria');
    state.character!.energy.affinity = 'legacy-energy';
    state.character!.raceId = 'legacy-race';
    state.character!.classId = 'legacy-class';
    state.character!.attributes.energetic = { mana: 11 };
    state.character!.inventory = { 'unknown-relic': 2 };
    state.sessions = [
      {
        id: 'active-legacy',
        activityId: 'mining',
        durationMs: 60_000,
        status: 'active',
        createdAt: 1_000,
        startedAt: 1_000,
        elapsedMs: 0,
        lastObservedAt: 1_000,
      },
      {
        id: 'queued-legacy',
        activityId: 'foraging',
        durationMs: 60_000,
        status: 'queued',
        createdAt: 1_000,
      },
    ];
    state.queue = ['active-legacy', 'queued-legacy'];
    state.events = [
      {
        id: 'old-item',
        type: 'item.acquired',
        itemId: 'unknown-item',
        quantity: 1,
        occurredAt: 1_000,
      },
    ];
    const content = loadContentPacks([testPack]);
    await mountApp({ state, content });
    await screen.findByRole('heading', { name: 'Aria' });
    content.races.delete('human');
    content.classes.delete('wanderer');
    content.items.delete('iron-ore');
    content.skills.clear();
    content.missions.clear();
    content.activities.delete('mining');
    content.activities.delete('foraging');
    tab('Atividades');
    fireEvent.click(screen.getByRole('button', { name: 'Treinamentos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Todas' }));
    tab('Início');

    expect(screen.getByRole('heading', { name: 'mining' })).toBeInTheDocument();
    expect(screen.getByText('unknown-item')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gerenciar fila' }));
    expect(screen.getByText('foraging · na fila')).toBeInTheDocument();
    expect(screen.getByText(/Nenhuma atividade desta categoria/)).toBeInTheDocument();
    tab('Missões');
    expect(screen.getByText('Nenhuma missão foi incluída no conteúdo ativo.')).toBeInTheDocument();
    tab('Personagem');
    expect(screen.getByText('legacy-race')).toBeInTheDocument();
    expect(screen.getByText('Raça carregada no save.')).toBeInTheDocument();
    expect(screen.getByText('legacy-class')).toBeInTheDocument();
    expect(screen.getByText('Classe carregada no save.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'legacy-energy' })).toBeInTheDocument();
    expect(screen.getAllByText('Mana')).toHaveLength(3);
    fireEvent.click(screen.getByRole('tab', { name: 'Habilidades' }));
    expect(screen.getByText('Nenhuma habilidade carregada.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    expect(screen.getAllByText('unknown-relic')).toHaveLength(2);
    expect(screen.getByText('×2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buscar item'), { target: { value: 'absent' } });
    expect(screen.getByText('Seu inventário está vazio.')).toBeInTheDocument();
  });

  it('filters quest, dungeon, and raid activities and opens combat sessions in combat', async () => {
    const state = gameWithCharacter('Aria');
    state.sessions = [
      {
        id: 'dungeon-session',
        activityId: 'lost-foundry',
        durationMs: 60_000,
        status: 'active',
        createdAt: 1_000,
        startedAt: 1_000,
        elapsedMs: 0,
        lastObservedAt: 1_000,
      },
    ];
    state.queue = ['dungeon-session'];
    await mountApp({ state, content: loadOfficialContent() });
    for (const category of ['Quests', 'Dungeons', 'Raids', 'Expedições']) {
      tab('Combate');
      fireEvent.click(await screen.findByRole('tab', { name: category }));
      expect(screen.getByRole('heading', { name: 'Combate e exploração' })).toBeInTheDocument();
    }
    tab('Início');
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(screen.getByRole('heading', { name: 'Combate e exploração' })).toBeInTheDocument();
  });

  it('falls back to official content, uses the default identifier, and reports corrupt enabled mods', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      'eternity-realms:mods:v1',
      JSON.stringify([
        {
          pack: {
            manifest: {
              id: 'broken.mod',
              name: 'Mod incompatível',
              version: '1.0.0',
              compatibleWith: '9.9.9',
            },
            records: [],
          },
          enabled: true,
        },
      ]),
    );
    vi.stubGlobal('crypto', { randomUUID: () => 'default-character-id' });
    const repository = new MemoryRepository();
    render(<GameApp repository={repository} storage={storage} clock={() => 1_000} />);
    fireEvent.change(await screen.findByLabelText('Nome do personagem'), {
      target: { value: 'Aria' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
    await screen.findByRole('heading', { name: 'Aria' });
    expect(repository.state?.character?.id).toBe('default-character-id');

    await openSettings('Mods');
    expect(screen.getByText(/declara compatibilidade com 9.9.9/)).toBeInTheDocument();
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Validar mods carregados' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Há erros no carregamento de mods.',
    );
  }, 10_000);

  it('loads imported mods into the active content catalogue when no custom pack is injected', async () => {
    const storage = new MemoryStorage();
    const repository = new MemoryRepository();
    render(<GameApp repository={repository} storage={storage} clock={() => 1_000} />);
    await screen.findByRole('button', { name: 'Criar personagem' });
    await openSettings('Mods');
    const pack = {
      manifest: { id: 'ui.test-pack', name: 'Pacote de interface', version: '1.0.0' },
      records: [
        {
          id: 'ui.test-shard',
          kind: 'item',
          name: 'Fragmento de teste',
          description: 'Item adicionado pelo gerenciador.',
          stackable: true,
        },
      ],
    };
    const file = fileWithText(JSON.stringify(pack), 'ui-test-pack.json');
    fireEvent.change(screen.getByLabelText('Importar mod local'), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Pacote de interface instalado e carregado.',
      ),
    );
    expect(screen.getByText('Carregado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Desabilitar mod' }));
    await waitFor(() => expect(screen.getByText('Desabilitado')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Remover mod' }));
    await waitFor(() => expect(screen.queryByText('Pacote de interface')).not.toBeInTheDocument());
  });

  it('disables session actions without a character and recovers from refresh and settings storage failures', async () => {
    const base = new MemoryStorage();
    const storage: StoragePort = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (key === 'eternity-realms:device-settings:v1')
          throw new Error('Settings storage unavailable.');
        base.setItem(key, value);
      },
    };
    const { repository } = await mountApp({ storage, content: testCatalog });
    tab('Personagem');
    expect(
      screen.getByText('Crie um personagem na tela Início para acessar os sistemas de personagem.'),
    ).toBeInTheDocument();
    tab('Atividades');
    expect(screen.getByRole('button', { name: 'Adicionar sessão' })).toBeDisabled();
    fireEvent.click(screen.getByRole('combobox', { name: /Selecionar atividade/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Mining' }));
    const miningCard = screen
      .getByRole('heading', { name: 'Mining' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(miningCard!).getByRole('button', { name: 'Ver detalhes' }));

    repository.failNext = true;
    vi.spyOn(repository, 'load').mockResolvedValue(null);
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.'),
    );
    await openSettings('Aparência e idioma');
    fireEvent.click(screen.getByRole('button', { name: 'Golden Frontier escuro' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Settings storage unavailable.'),
    );
  });

  it('keeps diagnostics when profile persistence and refresh reject non-Error values', async () => {
    const base = new MemoryStorage();
    const storage: StoragePort = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (key === PROFILE_STORE_KEY) throw 'profile index is locked';
        base.setItem(key, value);
      },
    };
    const repository = new MemoryRepository(gameWithCharacter());
    render(
      <GameApp
        repository={repository}
        content={testCatalog}
        clock={() => 1_000}
        storage={storage}
      />,
    );
    await screen.findByRole('heading', { name: 'Aria' });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    expect(document.querySelector('.combat-log')).toHaveTextContent(
      'Não foi possível atualizar o índice de personagens',
    );

    repository.failNext = true;
    repository.failNextError = 'database is read-only';
    tab('Atividades');
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.'),
    );
    await openSettings('Desenvolvimento e debug');

    vi.spyOn(repository, 'load').mockRejectedValueOnce('offline');
    const loadSpy = vi.mocked(repository.load);
    fireEvent.focus(window);
    await waitFor(() => expect(loadSpy).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.'),
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    expect(document.querySelector('.combat-log')).toHaveTextContent('Falha ao reconciliar o save');

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());

    const settingsErrorStorage: StoragePort = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (key === DEVICE_SETTINGS_KEY) throw 'settings are read-only';
        base.setItem(key, value);
      },
    };
    cleanup();
    const settingsRepository = new MemoryRepository(gameWithCharacter());
    render(
      <GameApp
        repository={settingsRepository}
        content={testCatalog}
        clock={() => 1_000}
        storage={settingsErrorStorage}
      />,
    );
    await screen.findByRole('heading', { name: 'Aria' });
    await openSettings('Aparência e idioma');
    fireEvent.click(screen.getByRole('button', { name: 'Golden Frontier escuro' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.'),
    );
  });

  it('organizes the five destinations and their dedicated subsections', async () => {
    const state = gameWithCharacter();
    state.character!.skills['magic-skill'] = { level: 5, experience: 25, extensions: {} };
    const content = loadOfficialContent();
    const legacySkill = content.skills.get('study-training')!;
    content.skills.set('legacy-skill', {
      ...legacySkill,
      id: 'legacy-skill',
      name: 'Legacy skill',
      activityIds: [],
      experiencePerLevel: undefined,
      milestones: undefined,
    });
    await mountApp({ state, content });
    const navigation = screen.getByRole('navigation', { name: 'Navegação principal' });
    expect(
      within(navigation)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Atividades', 'Combate', 'Início', 'Missões', 'Personagem']);

    tab('Atividades');
    expect(screen.getByRole('heading', { name: 'Atividades e sessões' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Treinamentos' }));
    expect(screen.getByRole('heading', { name: 'Meditação de Mana' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Todas' }));

    tab('Combate');
    expect(
      await screen.findByRole('heading', { name: 'Combate e exploração' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Bestiário' }));
    expect(screen.getByRole('heading', { name: 'Bestiário' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Arena' }));
    expect(
      screen.getByRole('combobox', { name: 'Construção salva para teste: Selecione' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Registros' }));
    expect(screen.getByRole('heading', { name: 'Combates recentes' })).toBeInTheDocument();

    tab('Missões');
    expect(screen.getByRole('heading', { name: 'Missões' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Diárias' }));
    expect(screen.getByRole('heading', { name: 'Rotina diária' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Semanais' }));
    expect(screen.getByRole('heading', { name: 'Semana de expedições' })).toBeInTheDocument();

    tab('Personagem');
    expect(screen.getByRole('heading', { name: 'Capacidades' })).toBeInTheDocument();
    expect(screen.getAllByText('Aura')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: 'Equipamentos' }));
    expect(screen.getByRole('heading', { name: 'Build equipada' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    expect(screen.getByRole('heading', { name: 'Inventário' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Habilidades' }));
    expect(screen.getByRole('heading', { name: 'Habilidades' })).toBeInTheDocument();
    const magicCard = screen.getByRole('heading', { name: 'Magia' }).closest('article');
    expect(magicCard).not.toBeNull();
    fireEvent.click(within(magicCard!).getByText('Marcos de progressão'));
    expect(within(magicCard!).getByText('Praticante · Nível 5 · Desbloqueado')).toBeInTheDocument();
    expect(within(magicCard!).getByText('Especialista · Nível 10 · Bloqueado')).toBeInTheDocument();
    expect(
      within(magicCard!).getByText('Aumenta em 10% o dano mágico de armas, técnicas e nós.'),
    ).toBeInTheDocument();
    const legacyCard = screen.getByRole('heading', { name: 'Legacy skill' }).closest('article');
    expect(legacyCard).not.toBeNull();
    expect(within(legacyCard!).getByText('Nível 0 · 0 / 100 XP')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Construções' }));
    expect(screen.getByRole('heading', { name: 'Editor universal de nós' })).toBeInTheDocument();

    tab('Início');
    expect(screen.getByText('As próximas conquistas aparecerão aqui.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Planejar atividades' }));
    expect(screen.getByRole('heading', { name: 'Atividades e sessões' })).toBeInTheDocument();
    tab('Início');
    fireEvent.click(screen.getByRole('button', { name: 'Explorar combate' }));
    expect(screen.getByRole('heading', { name: 'Combate e exploração' })).toBeInTheDocument();
    tab('Início');
    fireEvent.click(screen.getByRole('button', { name: 'Ver personagem' }));
    expect(screen.getByRole('heading', { name: 'Editor universal de nós' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Visão geral' }));
    expect(screen.getByRole('heading', { name: 'Capacidades' })).toBeInTheDocument();
    tab('Início');
    fireEvent.click(screen.getByRole('button', { name: 'Ver missões' }));
    expect(screen.getByRole('heading', { name: 'Missões' })).toBeInTheDocument();
  });

  it('starts from the packaged activity catalogue and opens an active session from home', async () => {
    const { repository } = await mountApp({
      state: gameWithCharacter('Aria'),
      content: loadOfficialContent(),
      makeId: () => 'gathering-session',
    });
    tab('Início');
    fireEvent.click(screen.getByRole('button', { name: 'Planejar atividades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Coleta' }));
    expect(screen.getByRole('heading', { name: 'Mineração' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Duração em minutos'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Adicionar à fila' })[0]!);
    await waitFor(() => expect(repository.state?.queue).toEqual(['gathering-session']));
    tab('Início');
    expect(screen.getByRole('heading', { name: 'Mineração' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(screen.getByRole('heading', { name: 'Atividades e sessões' })).toBeInTheDocument();
  });

  it('opens a dedicated activity sheet with progress, rewards, requirements and session controls', async () => {
    const state = gameWithCharacter();
    state.sessions = [
      {
        id: 'mining-cycle-1',
        activityId: 'mining',
        durationMs: 120_000,
        status: 'completed',
        createdAt: 10,
        finishedAt: 120_010,
      },
    ];
    const { repository } = await mountApp({ state, makeId: () => 'mining-cycle-2' });
    tab('Atividades');
    const card = screen
      .getByRole('heading', { name: 'Mineração' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(card!).getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByRole('heading', { name: 'Mineração' })).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2 min')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Benefícios' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Requisitos e progressão' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Planejar sessão' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await waitFor(() => expect(repository.state?.queue).toContain('mining-cycle-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar às atividades' }));
    expect(screen.getByRole('heading', { name: 'Atividades e sessões' })).toBeInTheDocument();
  });

  it('shows localized fallbacks for mod activities without rewards or linked skills', async () => {
    const content = {
      ...testCatalog,
      activities: new Map(testCatalog.activities),
      rewards: new Map(testCatalog.rewards),
    };
    const source = content.activities.get('mining')!;
    content.activities.set('arcane-routine', {
      ...source,
      id: 'arcane-routine',
      name: 'Rotina arcana',
      category: 'arcana',
      rewardId: 'missing-reward',
    });
    content.rewards.set('mod:unknown-item-reward', {
      ...content.rewards.get('mining-reward')!,
      id: 'mod:unknown-item-reward',
      items: [{ itemId: 'missing:crystal', quantity: 1 }],
    });
    content.activities.set('missing-drop-routine', {
      ...source,
      id: 'missing-drop-routine',
      name: 'Rotina de cristal',
      category: 'arcana',
      rewardId: 'mod:unknown-item-reward',
    });
    await mountApp({ state: gameWithCharacter('Aria'), content });
    tab('Atividades');
    const card = screen
      .getByRole('heading', { name: 'Rotina arcana' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(card!).getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByText('Atividade')).toBeInTheDocument();
    expect(screen.getByText('Nenhuma recompensa específica foi definida.')).toBeInTheDocument();
    expect(
      screen.getByText('Nenhuma habilidade está vinculada a esta atividade.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar às atividades' }));
    const missingDropCard = screen
      .getByRole('heading', { name: 'Rotina de cristal' })
      .closest<HTMLElement>('.activity-card');
    fireEvent.click(within(missingDropCard!).getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByText('missing:crystal ×1')).toBeInTheDocument();
  });

  it('keeps an unchanged SQLite refresh read-only to avoid redundant persistence and UI updates', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter() });
    expect(repository.transactionCount).toBe(0);
    const loadsBeforeRefresh = repository.loadCount;
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() => expect(repository.loadCount).toBeGreaterThan(loadsBeforeRefresh));
    expect(repository.transactionCount).toBe(0);
  });

  it('checkpoints active sessions and reconciles when the app returns to the foreground', async () => {
    nativeMocks.native = true;
    nativeMocks.setSnapshot
      .mockRejectedValueOnce('snapshot service unavailable')
      .mockRejectedValueOnce(new Error('snapshot storage unavailable'));
    vi.useFakeTimers();
    let now = 1_000;
    const state = gameWithCharacter();
    state.sessions = [
      {
        id: 'foreground-session',
        activityId: 'mining',
        durationMs: 60_000,
        status: 'active',
        createdAt: now,
        startedAt: now,
        elapsedMs: 0,
        lastObservedAt: now,
      },
    ];
    state.queue = ['foreground-session'];
    const repository = new MemoryRepository(state);
    const storage = new MemoryStorage();
    storage.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ backup: { frequency: 'daily', retention: 7 } }),
    );
    const view = render(
      <GameApp repository={repository} content={testCatalog} clock={() => now} storage={storage} />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'Aria' })).toBeInTheDocument();
    expect(nativeMocks.scheduleNotifications).toHaveBeenCalledTimes(1);
    expect(nativeMocks.setSnapshot).toHaveBeenCalledTimes(1);

    now += 15_000;
    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(repository.state?.sessions[0]).toMatchObject({
      elapsedMs: 15_000,
      lastObservedAt: 16_000,
    });
    expect(nativeMocks.scheduleNotifications).toHaveBeenCalledTimes(1);
    expect(nativeMocks.setSnapshot).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(repository.state?.sessions[0]).toMatchObject({
      elapsedMs: 15_000,
      lastObservedAt: 16_000,
    });

    const loads = repository.loadCount;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(repository.loadCount).toBe(loads);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    now += 1_000;
    await act(async () => {
      fireEvent.focus(window);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(repository.loadCount).toBeGreaterThan(loads);
    const loadsAfterFocus = repository.loadCount;
    await act(async () => {
      fireEvent.focus(window);
      await Promise.resolve();
    });
    expect(repository.loadCount).toBe(loadsAfterFocus);

    repository.failNext = true;
    repository.failNextError = 'disk unavailable';
    now += 15_000;
    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(repository.failNext).toBe(false);

    now += 30_000;
    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(repository.state?.sessions[0]?.status).toBe('completed');
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('creates and completes sessions once, keeping active progress when the clock moves backward', async () => {
    let now = 1_000;
    let serial = 0;
    const { repository } = await mountApp({
      content: testCatalog,
      clock: () => now,
      makeId: () => `s${++serial}`,
    });
    await createCharacterInUI('Aria');
    tab('Atividades');
    fireEvent.click(screen.getByRole('combobox', { name: 'Selecionar atividade: Mining' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mining' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await screen.findByText('Mining · em andamento');
    expect(repository.state?.queue).toEqual(['s2']);

    now += 1_800_000;
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() => expect(repository.state?.sessions[0]?.status).toBe('completed'));
    expect(repository.state?.character?.inventory['iron-ore']).toBe(2);
    expect(
      repository.state?.events.filter((event) => event.type === 'reward.granted'),
    ).toHaveLength(1);

    now = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() => expect(repository.state?.sessions[0]?.status).toBe('completed'));
    expect(repository.state?.character?.inventory['iron-ore']).toBe(2);
    expect(
      repository.state?.events.filter((event) => event.type === 'reward.granted'),
    ).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await screen.findByText('Mining · em andamento');
    now += 15_000;
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() => expect(repository.state?.sessions[1]?.elapsedMs).toBe(15_000));
    now = 500;
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() =>
      expect(repository.state?.sessions[1]).toMatchObject({ status: 'active', elapsedMs: 15_000 }),
    );
  });

  it('shows and records first-install news, then opens the release list from settings', async () => {
    const storage = new MemoryStorage();
    storage.values.delete('eternity-realms:changelog-seen:v1');
    await mountApp({ storage });
    expect(await screen.findByRole('dialog', { name: 'Novidades' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar jornada' }));
    expect(storage.getItem('eternity-realms:changelog-seen:v1')).toBe('0.1.0');
    await openSettings('Novidades e atualizações');
    fireEvent.click(screen.getByRole('button', { name: 'Novidades' }));
    expect(await screen.findByRole('dialog', { name: 'Novidades' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar novidades' }));
  });

  it('persists themes, motion, notification, backup and update preferences outside character saves', async () => {
    const { storage } = await mountApp();
    await openSettings('Aparência e idioma');
    fireEvent.click(screen.getByRole('button', { name: 'Golden Frontier escuro' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    fireEvent.click(screen.getByRole('switch', { name: 'Movimento reduzido' }));
    expect(document.documentElement.dataset.motion).toBe('reduced');
    fireEvent.change(screen.getByLabelText(/Tamanho da fonte/), { target: { value: '115' } });
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('1.15');
    expect(JSON.parse(storage.getItem('eternity-realms:device-settings:v1') ?? '{}')).toMatchObject(
      { theme: 'dark', motion: 'reduced', fontScale: 1.15 },
    );

    await openSettings('Notificações');
    fireEvent.click(screen.getByRole('switch', { name: 'Conclusão de sessões' }));
    expect(
      JSON.parse(storage.getItem('eternity-realms:device-settings:v1') ?? '{}').notifications
        .sessionComplete,
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ativar notificações no Android' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Notificações locais estão disponíveis na versão Android.',
    );

    await openSettings('Saves e backups');
    fireEvent.click(screen.getByRole('combobox', { name: 'Frequência automática: Desativada' }));
    fireEvent.click(screen.getByRole('option', { name: 'Diária' }));
    expect(
      JSON.parse(storage.getItem('eternity-realms:device-settings:v1') ?? '{}').backup.frequency,
    ).toBe('daily');
    await openSettings('Novidades e atualizações');
    fireEvent.click(screen.getByRole('combobox', { name: 'Canal de atualizações: Estável' }));
    fireEvent.click(screen.getByRole('option', { name: 'Prévia' }));
    expect(
      JSON.parse(storage.getItem('eternity-realms:device-settings:v1') ?? '{}').updateChannel,
    ).toBe('preview');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Não foi possível verificar sem conexão.',
      ),
    );
  });

  it('lets Yordles choose the combat rule created by the Dream Harvester', async () => {
    const state = gameWithCharacter('Puck');
    state.character!.raceId = 'yordle';
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    tab('Personagem');

    const preference = screen.getByRole('group', { name: 'Colhedor de Sonhos' });
    expect(within(preference).getByRole('button', { name: 'Espaço dobrado' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(preference).getByRole('button', { name: 'Tempo dilatado' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.yordleDreamRule).toBe('time-dilation'),
    );

    const polymorph = screen.getByRole('group', { name: 'Polimorfo' });
    expect(within(polymorph).getByRole('button', { name: 'Manter forma pequena' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(polymorph).getByRole('button', { name: 'Encolher abaixo de 40 cm' }));
    await waitFor(() =>
      expect(repository.state?.character?.racialPreferences?.yordlePolymorph).toBe('mini'),
    );
  });

  it('manages multiple characters and confirms reset and delete operations', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter('Aria') });
    await screen.findByText('Aria');
    await openSettings('Personagens');
    expect(screen.getByText('Aria')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Criar outro personagem'), {
      target: { value: 'Luna' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar outro personagem' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Luna'));
    expect(screen.getByText('Aria')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Trocar personagem' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Aria'));

    fireEvent.click(screen.getByRole('button', { name: 'Redefinir progresso' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'O progresso deste personagem será redefinido.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Aria'));
    fireEvent.click(screen.getByRole('button', { name: 'Excluir personagem' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Este personagem e suas sessões serão excluídos.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar operação' }));
    expect(repository.state?.character?.name).toBe('Aria');

    fireEvent.click(screen.getByRole('button', { name: 'Excluir personagem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Luna'));
    fireEvent.click(screen.getByRole('button', { name: 'Excluir personagem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character).toBeNull());
    expect(repository.state?.sessions).toEqual([]);
  });

  it('recovers to a clean state if the remaining profile disappears during deletion', async () => {
    const storage = new MissingRemainingProfileStorage();
    persistProfile(storage, gameWithCharacter('Aria'), 1_000);
    persistProfile(storage, gameWithCharacter('Luna'), 1_001);
    const { repository } = await mountApp({ state: gameWithCharacter('Aria'), storage });
    await openSettings('Personagens');
    fireEvent.click(screen.getByRole('button', { name: 'Excluir personagem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent(
      'Personagem excluído após a criação de um backup.',
    );
  });

  it('surfaces a raw backup storage failure before resetting character progress', async () => {
    const base = new MemoryStorage();
    const storage: StoragePort = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (key === LOCAL_BACKUPS_KEY) throw 'backup storage is full';
        base.setItem(key, value);
      },
    };
    await mountApp({ state: gameWithCharacter('Aria'), storage });
    await openSettings('Personagens');
    fireEvent.click(screen.getByRole('button', { name: 'Redefinir progresso' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.'),
    );
  });

  it('keeps character actions safe without a character and detects a missing local backup', async () => {
    const storage = new MemoryStorage();
    await mountApp({ storage });
    await openSettings('Personagens');
    fireEvent.click(screen.getByRole('button', { name: 'Redefinir progresso' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    fireEvent.click(screen.getByRole('button', { name: 'Excluir personagem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));

    await openSettings('Saves e backups');
    fireEvent.click(screen.getByRole('button', { name: 'Criar backup agora' }));
    await waitFor(() => expect(storage.getItem(LOCAL_BACKUPS_KEY)).toContain('manual-1000'));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:empty-save'),
      revokeObjectURL: vi.fn(),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Exportar save' }));
    expect(click).toHaveBeenCalledOnce();

    storage.setItem(LOCAL_BACKUPS_KEY, '[]');
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar backup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Backup não encontrado.'),
    );
  });

  it('uses safe fallbacks while the save is loading and restores a backup into the loaded state', async () => {
    const storage = new MemoryStorage();
    createLocalBackup(storage, gameWithCharacter('Restaurada'), 900);
    const repository = new MemoryRepository();
    let resolveLoad: (state: GameState | null) => void = () => undefined;
    vi.spyOn(repository, 'load').mockImplementation(
      () => new Promise((resolve) => (resolveLoad = resolve)),
    );
    render(
      <GameApp
        repository={repository}
        storage={storage}
        content={testCatalog}
        clock={() => 1_000}
      />,
    );
    await screen.findByRole('button', { name: 'Abrir configurações' });
    await openSettings('Saves e backups');
    fireEvent.click(screen.getByRole('button', { name: 'Exportar save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Criar backup agora' }));
    expect(JSON.parse(storage.getItem(LOCAL_BACKUPS_KEY) ?? '[]')).toHaveLength(1);
    fireEvent.click(await screen.findByRole('button', { name: 'Restaurar backup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Restaurada'));
    resolveLoad(repository.state);
  });

  it('uses a fresh state when creating a character and drops queue IDs absent from the save', async () => {
    const empty = createInitialGameState();
    empty.queue = ['removed-session'];
    const { repository } = await mountApp({ state: empty, content: testCatalog });
    tab('Atividades');
    expect(screen.getByText('Nenhuma sessão planejada.')).toBeInTheDocument();
    await openSettings('Personagens');
    fireEvent.change(screen.getByLabelText('Criar outro personagem'), {
      target: { value: 'Lua' },
    });
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Criar outro personagem' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Lua'));
  });

  it('ignores character switches while the save is still loading', async () => {
    const other = gameWithCharacter('Outro');
    const delayedStorage = new MemoryStorage();
    persistProfile(delayedStorage, other, 1_001);
    const delayedRepository = new MemoryRepository();
    let resolveLoad: (state: GameState | null) => void = () => undefined;
    vi.spyOn(delayedRepository, 'load').mockImplementation(
      () => new Promise((resolve) => (resolveLoad = resolve)),
    );
    render(<GameApp repository={delayedRepository} storage={delayedStorage} clock={() => 1_000} />);
    await screen.findByRole('button', { name: 'Abrir configurações' });
    await openSettings('Personagens');
    fireEvent.click(within(screen.getByText('Outro').closest('article')!).getByRole('button'));
    expect(delayedRepository.transactionCount).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao jogo' }));
    resolveLoad(gameWithCharacter('Atual'));
    await screen.findByRole('heading', { name: 'Atual' });
  });

  it('covers queued session edit, reorder, cancel and add fallbacks from a missing transaction state', async () => {
    const state = gameWithCharacter('Fila');
    state.sessions = [
      {
        id: 'active',
        activityId: 'mining',
        durationMs: 120_000,
        status: 'active',
        createdAt: 1_000,
        startedAt: 1_000,
        elapsedMs: 0,
        lastObservedAt: 1_000,
      },
      {
        id: 'queued-2',
        activityId: 'mining',
        durationMs: 120_000,
        status: 'queued',
        createdAt: 1_000,
      },
      {
        id: 'queued-3',
        activityId: 'mining',
        durationMs: 120_000,
        status: 'queued',
        createdAt: 1_000,
      },
    ];
    state.queue = ['active', 'queued-2', 'queued-3'];
    const { repository } = await mountApp({ state, clock: () => 1_000 });
    tab('Atividades');

    repository.returnNullNext = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar duração' })[0]!);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'A sessão selecionada não está mais disponível',
      ),
    );
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Mover sessão 3 para cima' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'A sessão selecionada não está mais disponível',
      ),
    );
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar sessão ativa' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Não há sessão ativa para cancelar'),
    );
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Crie um personagem antes de iniciar uma sessão',
      ),
    );
  });

  it('reports startup reconciliation failures and checkpoints active sessions idempotently', async () => {
    const startupRepository = new MemoryRepository();
    startupRepository.failNext = true;
    vi.spyOn(startupRepository, 'load').mockResolvedValue(null);
    render(
      <GameApp repository={startupRepository} storage={new MemoryStorage()} clock={() => 1_000} />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.');

    cleanup();
    let checkpoint: (() => void) | undefined;
    vi.spyOn(window, 'setInterval').mockImplementation((handler, timeout) => {
      if (timeout === 15_000 && typeof handler === 'function') checkpoint = handler as () => void;
      return 17 as unknown as ReturnType<typeof window.setInterval>;
    });
    const state = gameWithCharacter('Checkpoint');
    state.sessions = [
      {
        id: 'checkpoint-active',
        activityId: 'mining',
        durationMs: 60_000,
        status: 'active',
        createdAt: 1_000,
        startedAt: 1_000,
        elapsedMs: 0,
        lastObservedAt: 1_000,
      },
    ];
    state.queue = ['checkpoint-active'];
    const storage = new MemoryStorage();
    const { repository } = await mountApp({ state, storage, clock: () => 1_000 });
    await waitFor(() => expect(checkpoint).toBeTypeOf('function'));
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    repository.failNext = true;
    repository.failNextError = new Error('checkpoint write failed');
    await act(async () => {
      checkpoint?.();
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    repository.failNext = true;
    repository.failNextError = 'checkpoint write locked';
    await act(async () => {
      checkpoint?.();
      await Promise.resolve();
    });
    repository.returnNullNext = true;
    await act(async () => {
      checkpoint?.();
      await Promise.resolve();
    });
    expect(repository.transactionCount).toBeGreaterThanOrEqual(4);
  });

  it('covers settings mod error paths without changing the installed catalogue', async () => {
    const base = new MemoryStorage();
    let failure: unknown;
    const storage: StoragePort = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (key === MOD_STORE_KEY && failure) throw failure;
        base.setItem(key, value);
      },
    };
    await mountApp({ state: gameWithCharacter('Mods'), storage });
    await openSettings('Mods');
    const pack = {
      manifest: { id: 'failure.mod', name: 'Mod de falha', version: '1.0.0' },
      records: [],
    };
    fireEvent.change(screen.getByLabelText('Importar mod local'), {
      target: { files: [fileWithText(JSON.stringify(pack), 'failure.json')] },
    });
    await screen.findByText('Mod de falha');

    failure = new Error('toggle failed');
    fireEvent.click(screen.getByRole('switch', { name: 'Desabilitar mod' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('toggle failed');
    failure = 'toggle unavailable';
    fireEvent.click(screen.getByRole('switch', { name: 'Desabilitar mod' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao alterar o mod.');
    failure = new Error('remove failed');
    fireEvent.click(screen.getByRole('button', { name: 'Remover mod' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('remove failed');
    failure = 'remove unavailable';
    fireEvent.click(screen.getByRole('button', { name: 'Remover mod' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao remover o mod.');
  });

  it('runs development actions with missing optional state and missing transaction snapshots', async () => {
    const state = gameWithCharacter('Debug');
    state.combatRecords = undefined as unknown as GameState['combatRecords'];
    const { repository } = await mountApp({ state, content: loadOfficialContent() });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Inspecionar estado e RNG' }));
    expect(screen.getByRole('status')).toHaveTextContent('rngSeeds');

    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Simular combate' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Crie um personagem antes de iniciar uma sessão',
      ),
    );
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Conceder 100 XP' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Crie um personagem'));
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Avançar tempo virtual' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('tempo virtual foi processada'),
    );
  });

  it('includes persisted combat seeds in the debug inspection', async () => {
    const state = gameWithCharacter('Debug with combat record');
    state.combatRecords = [
      {
        id: 'debug-record',
        sessionId: 'debug-session',
        expeditionId: 'debug-expedition',
        seed: 314159,
        kills: 0,
        deaths: 0,
        experience: 0,
        drops: [],
        unlockedNodeIds: [],
        virtualDurationMs: 0,
        combats: [],
        completedAt: 1_000,
      },
    ];
    await mountApp({ state, content: loadOfficialContent() });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Inspecionar estado e RNG' }));

    expect(screen.getByRole('status')).toHaveTextContent(/"rngSeeds":\s*\[\s*314159\s*\]/);
  });

  it('shows unknown activity, mission reward, and equipment references from older content', async () => {
    const custom = loadContentPacks([
      {
        ...testPack,
        manifest: { id: 'test.legacy', name: 'Legacy', version: '1.0.0' },
        records: [
          ...testPack.records,
          {
            id: 'legacy-activity',
            kind: 'activity',
            name: 'Atividade esquecida',
            description: 'Categoria antiga.',
            rewardId: 'mining-reward',
            category: 'arcana-legacy',
          },
        ],
      },
    ]);
    const { container } = await mountApp({ state: gameWithCharacter('Legado'), content: custom });
    tab('Atividades');
    expect(within(container).getByText('Atividade')).toBeInTheDocument();

    cleanup();
    const content = loadOfficialContent();
    const mission = [...content.missions.values()].find((entry) => entry.id === 'first-steps')!;
    mission.reward.items = { ...mission.reward.items, 'legacy:reward': 2 };
    const state = gameWithCharacter('Legado');
    state.events.push({
      id: 'legacy-completion',
      type: 'session.completed',
      occurredAt: 1_000,
      sessionId: 'legacy-session',
      activityId: 'mining',
    });
    state.character!.equipment.primary = 'legacy:blade';
    const { repository } = await mountApp({ state, content, clock: () => 1_000 });
    await screen.findByRole('heading', { name: 'Legado' });
    tab('Missões');
    expect(screen.getByText('legacy:reward ×2')).toBeInTheDocument();
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Resgatar recompensa' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Equipamentos' }));
    expect(await screen.findByText('legacy:blade')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Forja' }));
    expect(screen.getByRole('heading', { name: 'Forja e builds' })).toBeInTheDocument();
  });

  it('creates, lists, restores and exports validated saves', async () => {
    const { repository, storage } = await mountApp({
      state: gameWithCharacter('Aria'),
      clock: () => 10_000,
    });
    await openSettings('Saves e backups');
    fireEvent.click(screen.getByRole('button', { name: 'Criar backup agora' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Backup criado e validado.');
    expect(screen.getByText(/Aria · manual/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar backup' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Restaurar este backup');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Backup restaurado após validação de integridade.',
    );
    expect(repository.state?.character?.name).toBe('Aria');

    const createObjectURL = vi.fn(() => 'blob:save');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Exportar save' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(repository.state?.character?.id).toBe('character-Aria');
    expect(storage.getItem('eternity-realms:backups:v1')).toContain('manual-10000');
  });

  it('loads the custom mod manager and debug operations against real state', async () => {
    const { repository, storage } = await mountApp({
      state: gameWithCharacter('Aria'),
      content: testCatalog,
    });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conceder 100 XP' }));
    await waitFor(() => expect(repository.state?.character?.experience.total).toBe(100));
    fireEvent.click(screen.getByRole('button', { name: 'Desbloquear nós carregados' }));
    await waitFor(() =>
      expect(repository.state?.character?.nodeLibrary?.unlockedNodeIds).toContain(
        'core:source-caster',
      ),
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    expect(screen.getByRole('heading', { name: 'Logs do jogo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Validar mods carregados' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Validação concluída: 0 mods instalados.',
    );

    await openSettings('Mods');
    const pack = {
      manifest: { id: 'test.mod', name: 'Mod de teste', version: '1.0.0' },
      records: [],
    };
    const file = new File([JSON.stringify(pack)], 'test.mod.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(pack) });
    fireEvent.change(screen.getByLabelText('Importar mod local'), { target: { files: [file] } });
    await screen.findByText('Mod de teste');
    expect(storage.getItem('eternity-realms:mods:v1')).toContain('test.mod');
    fireEvent.click(screen.getByRole('switch', { name: 'Desabilitar mod' }));
    await waitFor(() =>
      expect(JSON.parse(storage.getItem('eternity-realms:mods:v1') ?? '[]')[0].enabled).toBe(false),
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar mod' }));
    await waitFor(() =>
      expect(JSON.parse(storage.getItem('eternity-realms:mods:v1') ?? '[]')[0].enabled).toBe(true),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:enabled-mod-save'),
      revokeObjectURL: vi.fn(),
    });
    await openSettings('Saves e backups');
    fireEvent.click(screen.getByRole('button', { name: 'Criar backup agora' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Backup criado'));
    fireEvent.click(screen.getByRole('button', { name: 'Exportar save' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(storage.getItem(LOCAL_BACKUPS_KEY)).toContain('test.mod');
    await openSettings('Mods');
    fireEvent.click(screen.getByRole('button', { name: 'Remover mod' }));
    await waitFor(() =>
      expect(JSON.parse(storage.getItem('eternity-realms:mods:v1') ?? '[]')).toEqual([]),
    );

    const incompatible = {
      manifest: { id: 'old.mod', name: 'Mod antigo', version: '1.0.0', compatibleWith: '9.9.9' },
      records: [],
    };
    fireEvent.change(screen.getByLabelText('Importar mod local'), {
      target: { files: [fileWithText(JSON.stringify(incompatible), 'old.mod.json')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('declara compatibilidade com 9.9.9');
  });

  it('recovers from a persistence failure and validates missing starter content', async () => {
    const { repository } = await mountApp({ content: testCatalog });
    repository.failNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ocorreu um erro inesperado.');
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());

    const noStarterContent = loadContentPacks([
      { manifest: { id: 'empty', name: 'Vazio', version: '1.0.0' }, records: [] },
    ]);
    cleanup();
    const emptyRepository = new MemoryRepository();
    render(
      <GameApp
        repository={emptyRepository}
        content={noStarterContent}
        storage={new MemoryStorage()}
        clock={() => 1}
      />,
    );
    expect(
      await screen.findByText('Nenhuma raça está disponível neste conteúdo.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar personagem' })).toBeDisabled();
  });

  it('logs Error objects from profile persistence failures when verbose logs are enabled', async () => {
    const base = new MemoryStorage();
    const storage: StoragePort = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (key === PROFILE_STORE_KEY) throw new Error('profile index is read-only');
        base.setItem(key, value);
      },
    };
    await mountApp({ state: gameWithCharacter('Aria'), storage });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    expect(document.querySelector('.combat-log')).toHaveTextContent(
      'Não foi possível atualizar o índice de personagens',
    );
    expect(document.querySelector('.combat-log')).toHaveTextContent('profile index is read-only');
  });

  it('logs native backup, session, and mission notification Error failures', async () => {
    nativeMocks.native = true;
    nativeMocks.configure.mockRejectedValueOnce(new Error('backup schedule failed'));
    nativeMocks.scheduleNotifications.mockRejectedValueOnce(new Error('session notice failed'));
    let now = 1_000;
    const state = gameWithCharacter('Aria');
    state.sessions = [
      {
        id: 'mission-notice-session',
        activityId: 'mining',
        durationMs: 1_000,
        status: 'active',
        createdAt: now,
        startedAt: now,
        elapsedMs: 0,
        lastObservedAt: now,
      },
    ];
    state.queue = ['mission-notice-session'];
    const { repository } = await mountApp({ state, clock: () => now });
    await waitFor(() => expect(nativeMocks.configure).toHaveBeenCalled());
    await waitFor(() => expect(nativeMocks.scheduleNotifications).toHaveBeenCalledOnce());
    nativeMocks.scheduleNotifications.mockRejectedValueOnce(
      new Error('mission ready notice failed'),
    );
    now = 2_000;
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() =>
      expect(repository.state?.events.some((event) => event.type === 'session.completed')).toBe(
        true,
      ),
    );
    await waitFor(() => expect(nativeMocks.scheduleNotifications).toHaveBeenCalledTimes(2));
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    const logs = document.querySelector('.combat-log');
    expect(logs).toHaveTextContent('Não foi possível atualizar o agendamento de backups');
    expect(logs).toHaveTextContent('backup schedule failed');
    expect(logs).toHaveTextContent('Falha ao sincronizar a notificação de sessão');
    expect(logs).toHaveTextContent('session notice failed');
    expect(logs).toHaveTextContent('Falha ao notificar uma missão disponível');
    expect(logs).toHaveTextContent('mission ready notice failed');
  });

  it('guards development actions without a character or combat content', async () => {
    await mountApp({ content: testCatalog });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conceder 100 XP' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Crie um personagem antes de usar as ferramentas de desenvolvimento.',
      ),
    );

    cleanup();
    await mountApp({ state: gameWithCharacter('Aria'), content: testCatalog });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simular combate' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Nenhuma expedição de combate está carregada.',
      ),
    );
  });

  it('edits and reorders queued sessions, cancels the active cycle, and starts the next item', async () => {
    let serial = 0;
    const { repository } = await mountApp({
      state: gameWithCharacter(),
      content: testCatalog,
      makeId: () => `queue-${++serial}`,
    });
    tab('Atividades');
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await screen.findByText('Mining · em andamento');
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar sessão' }));
    await waitFor(() => expect(repository.state?.queue).toEqual(['queue-1', 'queue-2', 'queue-3']));

    const queuedDuration = screen.getByLabelText('Duração da sessão 2 em minutos');
    fireEvent.change(queuedDuration, { target: { value: '45' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar duração' })[0]!);
    await waitFor(() =>
      expect(
        repository.state?.sessions.find((session) => session.id === 'queue-2')?.durationMs,
      ).toBe(45 * 60_000),
    );
    fireEvent.change(screen.getByLabelText('Duração da sessão 2 em minutos'), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar duração' })[0]!);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A duração da sessão deve ser um número inteiro positivo.',
    );
    fireEvent.change(screen.getByLabelText('Duração da sessão 2 em minutos'), {
      target: { value: '45' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mover sessão 3 para cima' }));
    await waitFor(() => expect(repository.state?.queue).toEqual(['queue-1', 'queue-3', 'queue-2']));

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar sessão ativa' }));
    await waitFor(() =>
      expect(repository.state?.sessions.find((session) => session.id === 'queue-1')?.status).toBe(
        'cancelled',
      ),
    );
    await waitFor(() =>
      expect(repository.state?.sessions.find((session) => session.id === 'queue-3')?.status).toBe(
        'active',
      ),
    );
  });

  it('imports a valid save after preserving the old state and reports missing mod dependencies', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter('Original') });
    const imported = gameWithCharacter('Importado');
    const payload = createSaveFile(imported, {
      applicationVersion: '0.1.0',
      databaseVersion: 2,
      exportedAt: 4_000,
      modDependencies: [],
    });
    await openSettings('Saves e backups');
    const saveFile = fileWithText(payload, 'jornada.json');
    fireEvent.change(screen.getByLabelText('Importar save'), { target: { files: [saveFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Importado'));

    const incompatible = createSaveFile(gameWithCharacter('Incompatível'), {
      applicationVersion: '0.1.0',
      databaseVersion: 2,
      exportedAt: 5_000,
      modDependencies: ['missing.mod'],
    });
    fireEvent.change(screen.getByLabelText('Importar save'), {
      target: { files: [fileWithText(incompatible, 'incompatível.json')] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ative os mods exigidos por este save: missing.mod.',
    );
    expect(repository.state?.character?.name).toBe('Importado');
  });

  it('runs every development operation against the real game state and checks releases', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter('Aria') });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar recurso de teste' }));
    await waitFor(() => expect(repository.state?.character?.inventory['iron-ore']).toBe(5));
    fireEvent.click(screen.getByRole('button', { name: 'Avançar tempo virtual' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Uma hora de tempo virtual foi processada',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Simular combate' }));
    await waitFor(() => expect(repository.state?.combatRecords?.length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'Inspecionar estado e RNG' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('processedEventCount'),
    );

    await openSettings('Novidades e atualizações');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            tag_name: 'v0.2.0',
            html_url: 'https://github.com/SatoshoiDaemon/eternity-realms/releases/tag/v0.2.0',
            published_at: '2026-11-19T00:00:00Z',
            prerelease: false,
            draft: false,
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }));
    await waitFor(() =>
      expect(
        within(screen.getByLabelText('Novidades e atualizações')).getByRole('status'),
      ).toHaveTextContent('Nova versão disponível: 0.2.0'),
    );
    await openSettings('Sobre');
    expect(screen.getByRole('link', { name: 'Ver versões publicadas' })).toHaveAttribute(
      'href',
      'https://github.com/SatoshoiDaemon/eternity-realms/releases',
    );
  });

  it('handles current, preview, and offline update checks from settings', async () => {
    await mountApp({ state: gameWithCharacter('Aria') });
    await openSettings('Novidades e atualizações');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [
          {
            tag_name: 'v0.1.0',
            html_url: 'https://github.com/SatoshoiDaemon/eternity-realms/releases/tag/v0.1.0',
            published_at: '2026-11-19T00:00:00Z',
            prerelease: false,
            draft: false,
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Você está usando a versão mais recente.',
      ),
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'Canal de atualizações: Estável' }));
    fireEvent.click(screen.getByRole('option', { name: 'Prévia' }));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [
          {
            tag_name: 'v0.2.0-beta.1',
            html_url:
              'https://github.com/SatoshoiDaemon/eternity-realms/releases/tag/v0.2.0-beta.1',
            published_at: '2026-11-19T00:00:00Z',
            prerelease: true,
            draft: false,
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Nova versão disponível: 0.2.0-beta.1 · preview',
      ),
    );

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Não foi possível verificar sem conexão.',
      ),
    );
  });

  it('filters, copies, and exports verbose logs with recoverable clipboard errors', async () => {
    await mountApp({ state: gameWithCharacter('Aria') });
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Modo de desenvolvimento' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Nível mínimo: Rastreamento' }));
    fireEvent.click(screen.getByRole('option', { name: 'Aviso' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Subsistema: Todos' }));
    fireEvent.click(screen.getByRole('option', { name: 'Combate' }));
    expect(screen.getByRole('combobox', { name: 'Nível mínimo: Aviso' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Subsistema: Combate' })).toBeInTheDocument();

    vi.stubGlobal('navigator', { clipboard: undefined });
    fireEvent.click(screen.getByRole('button', { name: 'Copiar logs' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'A cópia de logs não está disponível neste ambiente.',
      ),
    );

    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Copiar logs' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Logs copiados.'));
    expect(writeText).toHaveBeenCalledOnce();

    const createObjectURL = vi.fn(() => 'blob:logs');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Exportar logs' }));
    expect(click).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:logs');
  });

  it('claims a completed main mission and supports inventory search and sorting', async () => {
    const state = gameWithCharacter('Aria');
    state.events.push({
      id: 'first-completion',
      type: 'session.completed',
      occurredAt: 1_000,
      sessionId: 'done',
      activityId: 'mining',
    });
    state.character!.inventory = {
      'iron-ore': 7,
      'wild-herb': 3,
      'legacy:item-z': 2,
      'legacy:item-a': 1,
    };
    const { repository } = await mountApp({ state, clock: () => 1_000 });

    tab('Missões');
    fireEvent.click(screen.getByRole('button', { name: 'Resgatar recompensa' }));
    await waitFor(() => expect(repository.state?.missionClaims).toContain('first-steps@main'));
    expect(repository.state?.character?.experience.total).toBe(20);
    expect(screen.getByRole('button', { name: 'Recompensa resgatada' })).toBeDisabled();

    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    expect(screen.getAllByText('legacy:item-z')).toHaveLength(2);
    expect(screen.getAllByText('legacy:item-a')).toHaveLength(2);
    expect(screen.getByText('Minério de ferro')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buscar item'), { target: { value: 'erva' } });
    expect(screen.getByText('Erva silvestre')).toBeInTheDocument();
    expect(screen.queryByText('Minério de ferro')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buscar item'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Ordenar: Nome' }));
    fireEvent.click(screen.getByRole('option', { name: 'Quantidade' }));
    const rows = screen.getAllByRole('listitem');
    expect(rows.findIndex((row) => row.textContent?.includes('Minério de ferro'))).toBeLessThan(
      rows.findIndex((row) => row.textContent?.includes('Erva silvestre')),
    );
  });

  it('uses a healing potion from the mobile inventory screen', async () => {
    const state = gameWithCharacter('Healer');
    state.character!.inventory['healing-potion'] = 1;
    state.character!.extensions.combatHp = 2;
    const { repository } = await mountApp({ state, clock: () => 1_000 });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar Poção de cura' }));
    await waitFor(() => expect(repository.state?.character?.inventory['healing-potion']).toBe(0));
    expect(repository.state?.character?.extensions.combatHp).toBe(5);
    expect(repository.state?.events.map((event) => event.type)).toContain('item.consumed');
  });

  it('treats persistent Mutant poison and bleeding from inventory', async () => {
    const state = gameWithCharacter('Mutant patient');
    state.character!.raceId = 'mutant';
    state.character!.inventory['mutant-postcombat-treatment'] = 1;
    state.character!.extensions.persistentCombatEffects = [
      { id: 'core:poison', category: 'dot', potency: 3, counter: 0, persistent: true },
      { id: 'core:bleeding', category: 'dot', potency: 2, counter: 0, persistent: true },
      { id: 'core:fragile', category: 'debuff', potency: 1, counter: 2, persistent: true },
    ];
    const { repository } = await mountApp({ state, clock: () => 1_000 });
    tab('Personagem');
    expect(screen.getByText('Rejeição Celular:')).toBeInTheDocument();
    expect(
      screen.getByText(/cura recebida por consumíveis fora de combate é reduzida pela metade/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));

    fireEvent.click(screen.getByRole('button', { name: 'Usar Antídoto Hemático' }));

    await waitFor(() =>
      expect(repository.state?.character?.inventory['mutant-postcombat-treatment']).toBe(0),
    );
    expect(repository.state?.character?.extensions.persistentCombatEffects).toEqual([
      expect.objectContaining({ id: 'core:fragile', potency: 1 }),
    ]);
    expect(repository.state?.events.map(({ type }) => type)).toContain('status.removed');
  });

  it('disables post-combat treatment when no curable persistent status is active', async () => {
    const state = gameWithCharacter('Healthy Mutant');
    state.character!.raceId = 'mutant';
    state.character!.inventory['mutant-postcombat-treatment'] = 1;
    const { repository } = await mountApp({ state, clock: () => 1_000 });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));

    expect(screen.getByRole('button', { name: 'Usar Antídoto Hemático' })).toBeDisabled();
    expect(repository.state?.character?.inventory['mutant-postcombat-treatment']).toBe(1);
  });

  it('installs an owned alchemical implant from the character screen', async () => {
    const state = gameWithCharacter('Implanter');
    state.character!.inventory['alchemical-implant-01'] = 1;
    state.character!.extensions.wallet = { fragments: 10_000 };
    state.character!.extensions.alchemicalCapacity = 5;
    const { repository } = await mountApp({ state, clock: () => 1_000 });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Implantes' }));
    expect(screen.getByRole('heading', { name: 'Implantes alquímicos' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Instalar' }));
    await waitFor(() =>
      expect(repository.state?.character?.extensions.installedImplants).toEqual(['implant-01']),
    );
    expect(repository.state?.character?.inventory['alchemical-implant-01']).toBe(0);
    expect(repository.state?.character?.extensions.wallet).toEqual({ fragments: 0 });
    expect(repository.state?.events.at(-1)).toMatchObject({
      type: 'implant.installed',
      implantId: 'implant-01',
      capacity: 5,
      load: 1,
    });
  });

  it('spends attribute points on physical and energetic stats from the character overview', async () => {
    const state = gameWithCharacter('Attributes');
    state.character!.extensions.attributePoints = 2;
    state.character!.attributes.energetic.mana = 1;
    const { repository } = await mountApp({ state });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Força' }));
    await waitFor(() => expect(repository.state?.character?.attributes.physical.strength).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Mana' }));
    await waitFor(() => expect(repository.state?.character?.attributes.energetic.mana).toBe(2));
    expect(repository.state?.character?.extensions.attributePoints).toBe(0);
  });

  it('keeps Chi training-only and disables energy allocation for Sem Afinidade', async () => {
    const state = gameWithCharacter('Chi cultivator');
    state.character!.attributes.energetic = { chi: 2, mana: 3, spirit: 1 };
    state.character!.extensions.attributePoints = 1;
    const { repository } = await mountApp({ state });
    tab('Personagem');

    expect(
      screen.getByText('O Chi cresce pelo cultivo de Aura e não recebe pontos diretamente.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aumentar Chi' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Aumentar Mana' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Sem afinidade' }));
    await waitFor(() => expect(repository.state?.character?.energy.affinity).toBe('unaffiliated'));
    expect(screen.getByRole('button', { name: 'Aumentar Mana' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Aumentar Espírito' })).toBeDisabled();
    const reserves = screen.getByLabelText('Reservas de energia');
    expect(within(reserves).queryByText('Aura')).not.toBeInTheDocument();
    expect(within(reserves).queryByText('Chi')).not.toBeInTheDocument();
    expect(within(reserves).queryByText('Mana')).not.toBeInTheDocument();
  });

  it('limits direct Mana and Spirit allocation to Mana characters', async () => {
    const state = gameWithCharacter('Aura cultivator');
    state.character!.attributes.energetic = { chi: 0, mana: 0, spirit: 0 };
    state.character!.extensions.attributePoints = 1;
    const { repository } = await mountApp({ state });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name: 'Aura' }));
    await waitFor(() => expect(repository.state?.character?.energy.affinity).toBe('aura'));

    expect(screen.getByRole('button', { name: 'Aumentar Chi' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Aumentar Mana' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Aumentar Espírito' })).toBeDisabled();
    expect(
      screen.getAllByText('Mana e Espírito pertencem ao caminho de Mana.').length,
    ).toBeGreaterThan(0);
    const auraReserves = screen.getByLabelText('Reservas de energia');
    expect(within(auraReserves).getByText('Aura')).toBeInTheDocument();
    expect(within(auraReserves).getByText('Chi')).toBeInTheDocument();
    expect(within(auraReserves).queryByText('Mana')).not.toBeInTheDocument();
  });

  it('lets the player choose an energy path and Mana affinities with usable type nodes', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter('Elementalist') });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name: 'Mana' }));
    await waitFor(() => expect(repository.state?.character?.energy.affinity).toBe('mana'));
    expect(screen.getByRole('button', { name: 'Aura' })).toBeDisabled();
    const manaReserves = screen.getByLabelText('Reservas de energia');
    expect(within(manaReserves).getByText('Mana')).toBeInTheDocument();
    expect(within(manaReserves).queryByText('Aura')).not.toBeInTheDocument();
    expect(within(manaReserves).queryByText('Chi')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Água' }));
    fireEvent.click(screen.getByRole('button', { name: 'Terra' }));
    await waitFor(() =>
      expect(repository.state?.character?.energy.affinities).toEqual(['water', 'earth']),
    );
    expect(repository.state?.character?.nodeLibrary?.unlockedNodeIds).toEqual([
      'core:type-earth',
      'core:type-water',
    ]);
    expect(screen.getByRole('button', { name: 'Água' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Água' }));
    await waitFor(() => expect(repository.state?.character?.energy.affinities).toEqual(['earth']));
    expect(repository.state?.character?.nodeLibrary?.unlockedNodeIds).toContain('core:type-water');
    fireEvent.click(screen.getByRole('button', { name: 'Água' }));
    await waitFor(() =>
      expect(repository.state?.character?.energy.affinities).toEqual(['earth', 'water']),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Selar afinidades escolhidas' }));
    await waitFor(() =>
      expect(repository.state?.character?.extensions.manaAffinitiesLocked).toBe(true),
    );
    expect(screen.getByRole('button', { name: 'Água' })).toBeDisabled();
  });

  it('shows the active Incomplete Sem Afinidade effects after path selection', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter('Sem afinidade') });
    tab('Personagem');
    fireEvent.click(screen.getByRole('button', { name: 'Sem afinidade' }));
    await waitFor(() =>
      expect(repository.state?.character?.energy).toMatchObject({
        affinity: 'unaffiliated',
        unaffiliatedStage: 'incomplete',
      }),
    );
    const activeEffects = await screen.findByRole('status');
    expect(activeEffects).toHaveTextContent('+40 em cada atributo físico');
    expect(activeEffects).toHaveTextContent('20% menos dano recebido');
    expect(activeEffects).toHaveTextContent('percepção de energia e alvos etéreos');
    expect(activeEffects).toHaveTextContent('armas físicas, mecânicas ou passivas');
    const reserves = screen.getByLabelText('Reservas de energia');
    expect(within(reserves).queryByText('Aura')).not.toBeInTheDocument();
    expect(within(reserves).queryByText('Mana')).not.toBeInTheDocument();
    expect(within(reserves).queryByText('Chi')).not.toBeInTheDocument();
  });

  it('renders currency rewards in the mission catalog', async () => {
    const official = loadOfficialContent();
    const baseMission = [...official.missions.values()][0]!;
    const missions = new Map(official.missions)
      .set('test:currency-reward', {
        ...baseMission,
        id: 'test:currency-reward',
        name: 'Contrato de recompensa',
        reward: { ...baseMission.reward, currencies: { fragments: 125 } },
      })
      .set('test:no-currency-reward', {
        ...baseMission,
        id: 'test:no-currency-reward',
        name: 'Contrato sem moeda',
        reward: { ...baseMission.reward, currencies: undefined },
      } as unknown as typeof baseMission);
    const content = { ...official, missions };
    await mountApp({ state: gameWithCharacter('Mission rewards'), content });
    tab('Missões');
    expect(await screen.findByText('+125 fragments')).toBeInTheDocument();
  });

  it('offers missing implant devices in the market and renders catalog fallbacks', async () => {
    const official = loadOfficialContent();
    const system = official.systems.get('system:alchemy')!;
    const entries = system.entries.map((entry) =>
      entry.id === 'implant-01'
        ? { ...entry, description: undefined, acquisitionPriceFragments: undefined }
        : entry,
    );
    const systems = new Map(official.systems).set('system:alchemy', {
      ...system,
      entries,
    } as SystemDefinition);
    const potion = official.items.get('healing-potion')!;
    const items = new Map(official.items).set('healing-potion', {
      ...potion,
      name: undefined,
    } as unknown as ItemDefinition);
    const content = { ...official, systems, items } as ContentCatalog;
    const state = gameWithCharacter('Market implant');
    state.character!.extensions.wallet = { fragments: undefined };
    state.character!.inventory['healing-potion'] = 1;
    const { repository } = await mountApp({ state, content });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    expect(screen.getByRole('button', { name: 'Usar healing-potion' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Implantes' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Adquirir na Loja de Fragmentos' })[0]!);
    expect(await screen.findByRole('heading', { name: 'Mercado e orbes' })).toBeInTheDocument();
    expect(repository.state?.character?.extensions.wallet).toEqual({ fragments: undefined });
  });

  it('handles stale character actions when a transaction reload returns an empty save', async () => {
    const state = gameWithCharacter('Stale action');
    state.character!.inventory['healing-potion'] = 1;
    state.character!.inventory['alchemical-implant-01'] = 1;
    state.character!.extensions.wallet = { fragments: 10_000 };
    state.character!.extensions.alchemicalCapacity = 5;
    state.character!.extensions.installedImplants = ['implant-20'];
    state.character!.extensions.brokenImplants = ['implant-20'];
    const { repository } = await mountApp({ state });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Implantes' }));
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Instalar' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Inventário' }));
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Usar Poção de cura' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Implantes' }));
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Remover implante quebrado' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('lets the player remove a soul anchor after its one use', async () => {
    const state = gameWithCharacter('Anchor');
    state.character!.extensions.installedImplants = ['implant-20'];
    state.character!.extensions.brokenImplants = ['implant-20'];
    state.character!.extensions.alchemicalCapacity = 5;
    state.character!.extensions.alchemicalLoad = 1;
    const { repository } = await mountApp({ state, clock: () => 1_000 });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Implantes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remover implante quebrado' }));
    await waitFor(() =>
      expect(repository.state?.character?.extensions.installedImplants).toEqual([]),
    );
    expect(repository.state?.character?.extensions.brokenImplants).toEqual([]);
    expect(repository.state?.character?.extensions.alchemicalLoad).toBe(0);
  });

  it('uses equipment slots and the forge to craft and equip a weapon', async () => {
    const state = gameWithCharacter('Aria');
    state.character!.inventory = { 'material-iron': 4, 'wild-herb': 2 };
    const { repository } = await mountApp({ state });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Equipamentos' }));
    await screen.findByRole('heading', { name: 'Forja e builds' });
    fireEvent.click(screen.getByRole('button', { name: 'Fabricar equipamento' }));
    await waitFor(() => expect(repository.state?.character?.inventory['gear:iron-maul']).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Equipar' }));
    await waitFor(() =>
      expect(repository.state?.character?.equipment.primary).toBe('gear:iron-maul'),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Visão geral' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Equipamentos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    await waitFor(() => expect(repository.state?.character?.equipment.primary).toBeNull());
    expect(repository.state?.character?.inventory['gear:iron-maul']).toBe(1);
  });

  it('rejects equipment changes if a transaction loses the character snapshot', async () => {
    const { repository } = await mountApp({ state: gameWithCharacter('Sem personagem') });
    tab('Personagem');
    fireEvent.click(screen.getByRole('tab', { name: 'Forja' }));
    await screen.findByRole('heading', { name: 'Forja e builds' });
    repository.returnNullNext = true;
    fireEvent.click(screen.getByRole('button', { name: 'Fabricar equipamento' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Crie um personagem antes de alterar equipamentos ou construções.',
    );
  });

  it('executes native backup, sharing and local notification integrations', async () => {
    nativeMocks.native = true;
    nativeMocks.checkPermissions.mockResolvedValue({ display: 'denied' });
    const state = gameWithCharacter('Aria');
    state.sessions = [
      {
        id: 'active-native',
        activityId: 'mining',
        durationMs: 1_000,
        status: 'active',
        createdAt: 1_000,
        startedAt: 1_000,
        elapsedMs: 0,
        lastObservedAt: 1_000,
      },
    ];
    state.queue = ['active-native'];
    let now = 1_000;
    const { repository } = await mountApp({ state, clock: () => now });
    await waitFor(() => expect(nativeMocks.scheduleNotifications).toHaveBeenCalled());
    expect(
      nativeMocks.scheduleNotifications.mock.calls
        .flatMap(([request]) => request.notifications)
        .every((notification) => notification.isExactNotification === false),
    ).toBe(true);
    expect(nativeMocks.cancelNotifications).toHaveBeenCalled();
    expect(nativeMocks.configure).toHaveBeenCalled();
    expect(nativeMocks.setMetadata).toHaveBeenCalled();

    await openSettings('Notificações');
    fireEvent.click(screen.getByRole('button', { name: 'Ativar notificações no Android' }));
    await waitFor(() => expect(nativeMocks.requestPermissions).toHaveBeenCalled());
    await openSettings('Saves e backups');
    fireEvent.click(screen.getByRole('button', { name: 'Criar backup agora' }));
    await waitFor(() => expect(nativeMocks.writeBackup).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Exportar save' }));
    await waitFor(() => expect(nativeMocks.share).toHaveBeenCalled());
    expect(nativeMocks.writeFile).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao jogo' }));
    now = 3_000;
    nativeMocks.scheduleNotifications.mockRejectedValue('notification worker unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar progresso' }));
    await waitFor(() => expect(repository.state?.sessions[0]?.status).toBe('completed'));
    await waitFor(() =>
      expect(
        nativeMocks.scheduleNotifications.mock.calls
          .flatMap(([request]) => request.notifications)
          .some((notification) => notification.title === 'Missão concluída'),
      ).toBe(true),
    );
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    expect(screen.getByText(/Falha ao notificar uma missão disponível/)).toBeInTheDocument();

    nativeMocks.readBackup.mockResolvedValue({
      payload: createSaveFile(gameWithCharacter('Restaurado'), {
        applicationVersion: '0.1.0',
        databaseVersion: 2,
        exportedAt: now,
        modDependencies: [],
      }),
    });
    await openSettings('Saves e backups');
    fireEvent.click(await screen.findByRole('button', { name: 'Restaurar backup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }));
    await waitFor(() => expect(repository.state?.character?.name).toBe('Restaurado'));
    expect(nativeMocks.readBackup).toHaveBeenCalledWith({ id: 'manual-1.json' });
  });

  it('keeps the automatic backup snapshot synchronized without reopening SQLite from a worker', async () => {
    nativeMocks.native = true;
    const storage = new MemoryStorage();
    storage.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ backup: { frequency: 'daily', retention: 7 } }),
    );

    await mountApp({ state: gameWithCharacter('Aria'), storage });
    await waitFor(() => expect(nativeMocks.setSnapshot).toHaveBeenCalled());

    const latestPayload = nativeMocks.setSnapshot.mock.calls.at(-1)?.[0]?.payload;
    expect(JSON.parse(latestPayload ?? '{}')).toMatchObject({ character: { name: 'Aria' } });
  });

  it('records native backup and session notification scheduling failures', async () => {
    nativeMocks.native = true;
    nativeMocks.configure.mockRejectedValue('worker unavailable');
    nativeMocks.setMetadata.mockRejectedValue(new Error('metadata unavailable'));
    nativeMocks.setSnapshot.mockRejectedValue('snapshot unavailable');
    nativeMocks.listBackups.mockRejectedValue('backup list unavailable');
    nativeMocks.scheduleNotifications.mockRejectedValue('notification service unavailable');
    nativeMocks.requestPermissions.mockRejectedValue('permission service unavailable');
    const state = gameWithCharacter('Aria');
    state.sessions = [
      {
        id: 'active-failure',
        activityId: 'mining',
        durationMs: 10_000,
        status: 'active',
        createdAt: 1_000,
        startedAt: 1_000,
        elapsedMs: 0,
        lastObservedAt: 1_000,
      },
    ];
    state.queue = ['active-failure'];
    const storage = new MemoryStorage();
    storage.setItem(
      DEVICE_SETTINGS_KEY,
      JSON.stringify({ backup: { frequency: 'daily', retention: 7 } }),
    );
    await mountApp({ state, clock: () => 1_000, storage });
    await waitFor(() => expect(nativeMocks.listBackups).toHaveBeenCalled());
    await waitFor(() => expect(nativeMocks.setSnapshot).toHaveBeenCalled());
    await openSettings('Notificações');
    fireEvent.click(screen.getByRole('button', { name: 'Ativar notificações no Android' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Não foi possível ativar as notificações.',
      ),
    );
    await openSettings('Desenvolvimento e debug');
    fireEvent.click(screen.getByRole('switch', { name: 'Habilitar logs verbosos' }));
    expect(document.querySelector('.combat-log')).toHaveTextContent(
      'Não foi possível atualizar o estado do backup automático',
    );
    expect(document.querySelector('.combat-log')).toHaveTextContent(
      'Não foi possível atualizar o agendamento de backups',
    );
    expect(document.querySelector('.combat-log')).toHaveTextContent(
      'Falha ao sincronizar a notificação de sessão',
    );
  });
});
