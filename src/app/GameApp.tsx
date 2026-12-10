import { Capacitor } from '@capacitor/core';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { loadOfficialContent, type ContentCatalog } from '../content/registry';
import { claimMission, getMissionProgress } from '../domain/mission-engine';
import { craftRecipe } from '../domain/crafting';
import { consumeItem, digestOrganicMaterial } from '../domain/item-use';
import {
  getAllImplantDefinitions,
  getAlchemicalLoad,
  getBrokenImplantIds,
  getDedalusSyndrome,
  getImplantCapacity,
  getInstalledImplants,
  installImplant,
  removeBrokenImplant,
} from '../domain/implants';
import {
  createCharacter,
  createInitialGameState,
  getStarterContentIdentity,
} from '../domain/model';
import { isEnergyResourceAvailable } from '../domain/energy-rules';
import {
  getActivityAccessError,
  getCharacterTraversalCapabilities,
  getTraversalCapabilityLabel,
} from '../domain/activity-access';
import {
  getAuraBenefits,
  getAuraRealm,
  getAvailableEnergyTechniques,
  saveAuraEgoManifestation,
  unlockAuraSuperego,
  unlockCelestialRestriction,
  type AuraEgoManifestationInput,
} from '../domain/energy-progression';
import { claimProdigy, getProdigyBenefits, type ProdigyArchetype } from '../domain/prodigies';
import { getSkillAndTechniqueRequirementMultiplier } from '../domain/character-requirements';
import { describeNextAuraRealmBenefits } from './aura-progress';
import { ManaProgression } from './ManaProgression';
import { RacialTechniqueLibrary } from './RacialTechniqueLibrary';
import { learnRacialTechnique } from '../domain/racial-technique-library';
import {
  getRacialAttributeChoices,
  getRacialPermanentEffectMilestones,
  getRacialSummonSize,
  getAvailableRacialForms,
  getDeactivatedRacialFeatureIds,
  getEffectiveRacialMechanics,
  getRacialFeatureDeactivation,
  getRacialPreferenceOptions,
  getRacialTransitionProgress,
  applyRacialTransition,
  selectRacialAttribute,
  selectRacialAnchorRegion,
  selectRacialElement,
  selectRacialForm,
  selectRacialPreference,
  selectRacialPreferenceFromRegistry,
  setRacialSummonSize,
} from '../domain/racial-progression';
import {
  getRacialNeedMissedIntervals,
  getRacialNeedPenalties,
  getRacialNeedStatusEffects,
} from '../domain/racial-needs';
import { getRacialRestState, getRacialRestStatusEffects } from '../domain/racial-rest';
import { getRacialConsciousnessShutdown } from '../domain/racial-consciousness';
import {
  getLearnedAdditionalRacialLanguage,
  getLearnableAdditionalRacialLanguages,
  hasRacialLanguageCapabilities,
  learnAdditionalRacialLanguage,
} from '../domain/racial-languages';
import {
  getActiveRacialTeleportMasks,
  getRacialTeleportMaskCooldownUntil,
  markRacialTeleportDestination,
} from '../domain/racial-teleport-masks';
import {
  getRacialCombatActionPriority,
  moveRacialCombatActionPriority,
} from '../domain/racial-action-priority';
import { loadControlledCombatants } from '../domain/controlled-entities';
import { getPersistentCombatEffects } from '../domain/persistent-combat-effects';
import { getPendingCombatStartEffects } from '../domain/racial-moral-consequences';
import { combatStatusDuration, combatStatusPotency } from './combat-status-format';
import {
  areCombatActionAuthoringDraftsValid,
  createCombatActionAuthoringExtensions,
  getAuthoredCombatActionFieldValue,
  getCombatActionAuthoringDraftValue,
  type CombatActionAuthoringDrafts,
} from '../domain/combat-action-authoring';
import { grantSacrificialWish, isCharacterProgressionLocked } from '../domain/sacrificial-wishes';
import { createRacialTalent } from '../domain/racial-talents';
import { createFeralProfile } from '../domain/feral-profile';
import { getRacialHeight, setRacialHeight } from '../domain/racial-height';
import { getBiologicalAgeYears, initializeBiologicalAge } from '../domain/biological-age';
import { awardExperience, grantItems, spendAttributePoint } from '../domain/progression';
import {
  selectEnergyPath,
  selectManaAffinities,
  sealManaAffinities,
  type EnergyPath,
} from '../domain/mana-affinities';
import {
  cancelActiveSession,
  editQueuedSession,
  enqueueSession,
  getSessionProgress,
  reconcileSessions,
  reorderQueuedSession,
} from '../domain/session-engine';
import type { Character, CharacterGenderIdentity, GameState, Session } from '../domain/types';
import {
  configureAutomaticBackups,
  isNativeBackupAvailable,
  listNativeBackups,
  readNativeBackup,
  setBackupSnapshot,
  setBackupMetadata,
  writeNativeBackup,
} from '../native/backup-scheduler';
import {
  localNotificationPort,
  notifyMissionReady,
  requestLocalNotificationPermission,
  syncSessionNotification,
} from '../native/session-notifications';
import { createLocalBackup, listLocalBackups, restoreLocalBackup } from './local-backups';
import { RacialTalentPanel } from './RacialTalentPanel';
import { FeralProfilePanel } from './FeralProfilePanel';
import { RacialHeightPanel } from './RacialHeightPanel';
import { RacialTrueNamePanel } from './RacialTrueNamePanel';
import { RacialCombatShutdownPanel } from './RacialCombatShutdownPanel';
import { AuraEgoComposer } from './AuraEgoComposer';
import {
  assertModDependenciesAvailable,
  importContentMod,
  getModStatuses,
  loadInstalledContentState,
  removeInstalledMod,
  setModEnabled,
  type ModStatus,
} from './mod-store';
import {
  listProfiles,
  loadProfile,
  persistProfile,
  removeProfile,
  requireProfile,
  type ProfileSummary,
} from './profile-store';
import { parseSaveFile, createSaveFile } from '../persistence/save-format';
import {
  loadDeviceSettings,
  saveDeviceSettings,
  applyDeviceSettings,
  type DeviceSettings,
  type StoragePort,
} from './device-settings';
import {
  APPLICATION_VERSION,
  bundledChangelogs,
  checkLatestRelease,
  getUnseenChangelogs,
  recordChangelogSeen,
} from './changelog';
import { DebugLog } from './debug-log';
import { t, type TranslationKey, userFacingError } from './i18n';
import { GameSelect } from './GameSelect';
import type {
  BackupSummary,
  DebugAction,
  DebugLevel,
  DebugSubsystem,
  InstalledModSummary,
} from './SettingsScreen';
import './game-app.css';
import '../visual/styles/foundation.css';
import '../visual/styles/atelier.css';
import { unequipItem, type EquipmentSlot } from '../domain/forge';
import { unlockNodes } from '../nodes/library';
import { exportTextFile } from '../native/file-actions';
import { MarketPanel } from './MarketPanel';
import { attachAudioLifecycle, proceduralAudio } from '../visual/audio-engine';
import { createSemanticPalette } from '../visual/palette';
import { createSpriteMarkup, encodeSvg } from '../visual/sprite-atlas';
import { resolveVisualIcon } from '../visual/icon-assets';
import {
  performanceNow,
  recordPerformanceCounter,
  recordPerformanceEvent,
} from '../performance/runtime-metrics';
import { SacrificialWishPanel } from './SacrificialWishPanel';

export interface GameRepositoryPort {
  transact(reducer: (current: GameState | null) => GameState): Promise<GameState>;
  load?(): Promise<GameState | null>;
}

interface GameAppProps {
  repository: GameRepositoryPort;
  content?: ContentCatalog;
  clock?: () => number;
  makeId?: () => string;
  storage?: StoragePort;
}

type MainTab = 'activities' | 'combat' | 'home' | 'missions' | 'character';
type CombatView =
  'expeditions' | 'quests' | 'dungeons' | 'raids' | 'bestiary' | 'arena' | 'records';
type CharacterView =
  'overview' | 'equipment' | 'inventory' | 'skills' | 'forge' | 'nodes' | 'implants';

const OFFICIAL_CONTENT = loadOfficialContent();
const ICON_ASSET_IDS: Record<string, string> = {
  spark: 'visual:verdant-mana',
  sword: 'visual:sword-frontier',
  home: 'visual:frontier-keep',
  scroll: 'visual:gold-line',
  person: 'visual:wayfarer',
  settings: 'visual:oak-rosette',
  back: 'visual:compass',
};
const iconDataCache = new Map<string, string>();
const SettingsScreen = lazy(() =>
  import('./SettingsScreen').then((module) => ({ default: module.SettingsScreen })),
);
const PhaseTwoPanels = lazy(() =>
  import('./PhaseTwoPanels').then((module) => ({ default: module.PhaseTwoPanels })),
);
function sameGameSnapshot(left: GameState, right: GameState): boolean {
  return JSON.stringify({ ...left, revision: 0 }) === JSON.stringify({ ...right, revision: 0 });
}
function localizedStatLabel(id: string): string {
  const keys: Record<string, TranslationKey> = {
    vigor: 'phase.attribute.vigor',
    resistance: 'phase.attribute.resistance',
    speed: 'phase.attribute.speed',
    dexterity: 'phase.attribute.dexterity',
    precision: 'phase.attribute.precision',
    strength: 'phase.attribute.strength',
    aura: 'energy.aura',
    chi: 'energy.chi',
    mana: 'energy.mana',
    spirit: 'energy.spirit',
    none: 'energy.none',
    unaffiliated: 'energy.unaffiliated.incomplete',
    unawakened: 'energy.unawakened',
    fire: 'energy.fire',
    earth: 'energy.earth',
    shadow: 'energy.shadow',
    poison: 'energy.poison',
    light: 'energy.light',
    air: 'energy.air',
    water: 'energy.water',
  };
  const key = keys[id.toLowerCase()];
  return key ? t(key) : id;
}
const emptySettingsStorage: StoragePort = {
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
};
const navigation: Array<{ id: MainTab; label: string; icon: string }> = [
  { id: 'activities', label: t('nav.activities'), icon: 'spark' },
  { id: 'combat', label: t('nav.combat'), icon: 'sword' },
  { id: 'home', label: t('nav.home'), icon: 'home' },
  { id: 'missions', label: t('nav.missions'), icon: 'scroll' },
  { id: 'character', label: t('nav.character'), icon: 'person' },
];

const activityCategories = [
  {
    id: 'training',
    label: t('activity.category.training'),
    values: ['training', 'meditation', 'study'],
  },
  { id: 'gathering', label: t('activity.category.gathering'), values: ['gathering', 'collection'] },
  {
    id: 'production',
    label: t('activity.category.production'),
    values: ['production', 'crafting'],
  },
  { id: 'profession', label: t('activity.category.profession'), values: ['profession', 'skill'] },
  { id: 'skills', label: t('activity.category.skills'), values: ['development'] },
  { id: 'rest', label: t('activity.category.rest'), values: ['rest'] },
  { id: 'market', label: t('activity.category.market'), values: [] },
  { id: 'all', label: t('activity.category.all'), values: ['all'] },
] as const;

const combatNavigation: Array<{ id: CombatView; label: string }> = [
  { id: 'expeditions', label: t('combat.expeditions') },
  { id: 'quests', label: t('combat.quests') },
  { id: 'dungeons', label: t('combat.dungeons') },
  { id: 'raids', label: t('combat.raids') },
  { id: 'bestiary', label: t('combat.bestiary') },
  { id: 'arena', label: t('combat.arena') },
  { id: 'records', label: t('combat.records') },
];

const characterNavigation: Array<{ id: CharacterView; label: string }> = [
  { id: 'overview', label: 'Visão geral' },
  { id: 'equipment', label: 'Equipamentos' },
  { id: 'inventory', label: 'Inventário' },
  { id: 'skills', label: 'Habilidades' },
  { id: 'implants', label: 'Implantes' },
  { id: 'forge', label: 'Forja' },
  { id: 'nodes', label: 'Construções' },
];
const changelogCategoryKeys = {
  added: 'settings.changelog.added',
  improved: 'settings.changelog.improved',
  changed: 'settings.changelog.changed',
  fixed: 'settings.changelog.fixed',
  removed: 'settings.changelog.removed',
  technical: 'settings.changelog.technical',
} as const;

export function Icon({ name }: { name: string }) {
  const id = ICON_ASSET_IDS[name] ?? ICON_ASSET_IDS.spark!;
  const root = document.documentElement;
  const mode =
    root.dataset.theme === 'light' ||
    (root.dataset.theme === 'system' &&
      globalThis.matchMedia?.('(prefers-color-scheme: light)').matches)
      ? 'light'
      : 'dark';
  const cacheKey = `${id}:${mode}`;
  let src = iconDataCache.get(cacheKey);
  if (!src) {
    const asset = resolveVisualIcon(OFFICIAL_CONTENT.visuals, id)!;
    src = encodeSvg(createSpriteMarkup(asset, createSemanticPalette(mode)));
    iconDataCache.set(cacheKey, src);
  }
  return <img className="procedural-icon" src={src} alt="" aria-hidden="true" />;
}

function RouteSigil({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 256 256"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
    >
      <path d="M 176.00 44.86 A 96 96 0 0 1 195.88 195.88 L 176.08 176.08 A 68 68 0 0 0 162.00 69.11 Z" />
      <path d="M 176.00 211.14 A 96 96 0 0 1 35.27 152.85 L 62.32 145.60 A 68 68 0 0 0 162.00 186.89 Z" />
      <path d="M 32.00 128.00 A 96 96 0 0 1 103.15 35.27 L 110.40 62.32 A 68 68 0 0 0 60.00 128.00 Z" />
      <path d="M 116 178 V 126 L 88 98 L 102 84 L 128 110 L 154 84 L 168 98 L 140 126 V 178 Z" />
    </svg>
  );
}

function OrbitMark() {
  return (
    <svg className="arcane-orbit" viewBox="0 0 240 240" aria-hidden="true">
      <circle className="orbit-ring orbit-ring-a" cx="120" cy="120" r="91" />
      <circle className="orbit-ring orbit-ring-b" cx="120" cy="120" r="71" />
      <path className="orbit-star" d="m120 30 14 73 73 17-73 14-14 73-14-73-73-14 73-17 14-73Z" />
      <path className="orbit-core" d="m120 84 10 26 26 10-26 10-10 26-10-26-26-10 26-10 10-26Z" />
    </svg>
  );
}

function getSessionName(session: Session, content: ContentCatalog): string {
  return `${content.activities.get(session.activityId)?.name ?? session.activityId} · ${session.status === 'active' ? t('common.active') : t('common.queued')}`;
}

export function SessionProgress({
  session,
  clock,
  content,
}: {
  session: Session;
  clock: () => number;
  content: ContentCatalog;
}) {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(clock()), 1_000);
    return () => window.clearInterval(timer);
  }, [clock]);
  const progress = getSessionProgress(session, now);
  return (
    <div className="session-progress-view">
      <div className="progress-orb" aria-hidden="true">
        <OrbitMark />
        <span>{Math.round(progress.fraction * 100)}%</span>
      </div>
      <div className="progress-copy">
        <div className="session-title-row">
          <strong>{getSessionName(session, content)}</strong>
          <span>
            {Math.floor(progress.elapsedMs / 60_000)} / {Math.ceil(session.durationMs / 60_000)} min
          </span>
        </div>
        <div
          className="arcane-progress"
          role="progressbar"
          aria-label={t('session.progressLabel')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.fraction * 100)}
        >
          <svg viewBox="0 0 100 8" preserveAspectRatio="none">
            <rect x="0" y="1" width="100" height="6" rx="3" />
            <rect
              className="progress-fill"
              x="0"
              y="1"
              width={`${Math.max(1, progress.fraction * 100)}%`}
              height="6"
              rx="3"
            />
          </svg>
        </div>
        <span className="muted">{t('session.universalFlow')}</span>
      </div>
    </div>
  );
}

function AppError({ message }: { message: string }) {
  return message ? (
    <p className="error-banner" role="alert">
      {message}
    </p>
  ) : null;
}

function AppTabs({ active, onChange }: { active: MainTab; onChange: (tab: MainTab) => void }) {
  return (
    <nav className="game-bottom-nav" aria-label={t('nav.main')}>
      {navigation.map((entry) => (
        <button
          key={entry.id}
          className={`nav-button ${entry.id === 'home' ? 'home-button' : ''}`}
          type="button"
          aria-current={active === entry.id ? 'page' : undefined}
          onClick={() => onChange(entry.id)}
        >
          <span className="nav-icon">
            <Icon name={entry.icon} />
          </span>
          <span>{entry.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function GameApp({
  repository,
  content: suppliedContent,
  clock = Date.now,
  makeId = () => crypto.randomUUID(),
  storage: suppliedStorage,
}: GameAppProps) {
  recordPerformanceCounter('react.game-app.renders');
  const storage = suppliedStorage ?? emptySettingsStorage;
  const [initialContentState] = useState(() => {
    const startedAt = performanceNow();
    recordPerformanceEvent('content.installed-load.begin');
    const initial = suppliedContent
      ? { content: suppliedContent, mods: getModStatuses(storage) }
      : loadInstalledContentState(storage, OFFICIAL_CONTENT);
    recordPerformanceEvent('content.installed-load.end', {
      durationMs: Math.round((performanceNow() - startedAt) * 10) / 10,
      packs: initial.content.packIds.length,
      mods: initial.mods.length,
    });
    return initial;
  });
  const [content, setContent] = useState<ContentCatalog>(initialContentState.content);
  const [mods, setMods] = useState<ModStatus[]>(initialContentState.mods);
  const [deviceSettings, setDeviceSettings] = useState<DeviceSettings>(() =>
    loadDeviceSettings(storage),
  );
  const [state, setState] = useState<GameState | null>(null);
  const [name, setName] = useState('');
  const [genderIdentity, setGenderIdentity] = useState<CharacterGenderIdentity>('unspecified');
  const [selectedRaceId, setSelectedRaceId] = useState('');
  const [combatActionAuthoringDrafts, setCombatActionAuthoringDrafts] =
    useState<CombatActionAuthoringDrafts>({});
  const [activityId, setActivityId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [durationDrafts, setDurationDrafts] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<MainTab>('home');
  const [combatView, setCombatView] = useState<CombatView>('expeditions');
  const [activityCategory, setActivityCategory] = useState<string>('all');
  const [activityDetailId, setActivityDetailId] = useState<string | null>(null);
  const [characterView, setCharacterView] = useState<CharacterView>('overview');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [profiles, setProfiles] = useState<ProfileSummary[]>(() => listProfiles(storage));
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [logLevel, setLogLevel] = useState<DebugLevel>('trace');
  const [logSubsystem, setLogSubsystem] = useState<DebugSubsystem>('all');
  const [updateMessage, setUpdateMessage] = useState('');
  const [showChangelog, setShowChangelog] = useState(
    () => getUnseenChangelogs(storage.getItem('eternity-realms:changelog-seen:v1')).length > 0,
  );
  const [unseenNotes, setUnseenNotes] = useState(() =>
    getUnseenChangelogs(storage.getItem('eternity-realms:changelog-seen:v1')),
  );
  const [missionCadence, setMissionCadence] = useState<'main' | 'secondary' | 'daily' | 'weekly'>(
    'main',
  );
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventorySort, setInventorySort] = useState('name');
  const logger = useRef(new DebugLog(2_000, clock));
  const refreshInFlight = useRef<Promise<GameState> | null>(null);
  const lastBackgroundRefresh = useRef(0);
  const [settingError, setSettingError] = useState('');
  const [notificationPermissionRevision, setNotificationPermissionRevision] = useState(0);
  const previousMissionState = useRef<GameState | null>(null);
  const lastNotificationSync = useRef<string | null>(null);
  const currentRouteKey = [
    settingsOpen ? 'settings' : tab,
    combatView,
    activityCategory,
    activityDetailId ?? '',
    characterView,
    missionCadence,
  ].join(':');
  const gameContentRef = useRef<HTMLDivElement>(null);
  const routeScrollPositions = useRef(new Map<string, number>());
  const routeKeyRef = useRef(currentRouteKey);
  const hardwareBackHandler = useRef<(() => boolean) | null>(null);

  const saveRouteScroll = useCallback(() => {
    routeScrollPositions.current.set(routeKeyRef.current, gameContentRef.current!.scrollTop);
  }, []);

  useLayoutEffect(() => {
    if (routeKeyRef.current === currentRouteKey) return;
    gameContentRef.current!.scrollTop = routeScrollPositions.current.get(currentRouteKey) ?? 0;
    routeKeyRef.current = currentRouteKey;
  }, [currentRouteKey]);

  useLayoutEffect(() => {
    recordPerformanceCounter('react.game-app.commits');
    recordPerformanceEvent('react.game-app.commit', { hasSave: state !== null });
  });
  const hasRestoredCharacter = Boolean(state?.character);
  useEffect(() => {
    if (!hasRestoredCharacter) return;
    recordPerformanceEvent('navigation.prefetch.phase-two.begin');
    void import('./PhaseTwoPanels')
      .then(() => {
        recordPerformanceEvent('navigation.prefetch.phase-two.ready');
      })
      .catch(() => undefined);
  }, [hasRestoredCharacter]);
  const activeContent = suppliedContent ?? content;
  const atelierVisuals = useMemo(() => [...activeContent.visuals.values()], [activeContent]);
  const atelierAudioCues = useMemo(() => [...activeContent.audioCues.values()], [activeContent]);
  const selectableRaces = [...activeContent.races.values()].sort((left, right) =>
    left.name.localeCompare(right.name, 'pt-BR'),
  );
  const selectedRace = activeContent.races.get(selectedRaceId) ?? selectableRaces[0];
  const selectedRaceAuthoringActions = (selectedRace?.combatActions ?? []).filter(
    (action) => action.authoring,
  );

  const persistProfileState = useCallback(
    (next: GameState) => {
      if (!next.character) return;
      try {
        persistProfile(
          storage,
          next,
          clock(),
          mods.filter((mod) => mod.enabled).map((mod) => mod.id),
        );
        const updatedProfiles = listProfiles(storage);
        setProfiles((current) =>
          JSON.stringify(current) === JSON.stringify(updatedProfiles) ? current : updatedProfiles,
        );
      } catch (error) {
        logger.current.write(
          'warn',
          'persistence',
          'Não foi possível atualizar o índice de personagens.',
          { error: error instanceof Error ? error.message : String(error) },
        );
      }
    },
    [clock, mods, storage],
  );

  const refresh = useCallback((): Promise<GameState> => {
    if (refreshInFlight.current) return refreshInFlight.current;
    let persistLoadedState = true;
    const restoreStartedAt = performanceNow();
    recordPerformanceEvent('save.restore.begin');
    const task = (async () => {
      if (repository.load) {
        recordPerformanceEvent('save.restore.read.begin');
        const current = await repository.load();
        recordPerformanceEvent('save.restore.read.end', { found: current !== null });
        if (current) {
          const reconciled = reconcileSessions(current, clock(), activeContent);
          if (sameGameSnapshot(current, reconciled)) {
            persistLoadedState = Boolean(
              current.character &&
              !profiles.some((profile) => profile.id === current.character?.id),
            );
            return current;
          }
        }
      }
      return repository.transact((current) =>
        reconcileSessions(current ?? createInitialGameState(), clock(), activeContent),
      );
    })();
    refreshInFlight.current = task;
    void task
      .then((next) => {
        recordPerformanceEvent('save.restore.state-ready', {
          durationMs: Math.round((performanceNow() - restoreStartedAt) * 10) / 10,
          hasCharacter: next.character !== null,
        });
        setState((previous) => (previous && sameGameSnapshot(previous, next) ? previous : next));
        if (persistLoadedState) persistProfileState(next);
        setErrorMessage('');
        logger.current.write('debug', 'sessions', 'Sessões reconciliadas.', {
          revision: next.revision,
          activeSession: next.queue[0] ?? null,
        });
      })
      .catch((error: unknown) => {
        setErrorMessage(userFacingError(error));
        logger.current.write('error', 'persistence', 'Falha ao reconciliar o save.', {
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
      })
      .finally(() => {
        refreshInFlight.current = null;
      });
    return task;
  }, [activeContent, clock, persistProfileState, profiles, repository]);

  const transact = useCallback(
    async (
      reducer: (current: GameState | null) => GameState,
      subsystem:
        'app' | 'sessions' | 'combat' | 'persistence' | 'mods' | 'nodes' | 'notifications' = 'app',
    ) => {
      try {
        const next = await repository.transact((current) => {
          const updated = reducer(current);
          if (!updated.character) return updated;
          return {
            ...updated,
            character: initializeBiologicalAge(updated.character, clock()),
          };
        });
        setState(next);
        persistProfileState(next);
        setErrorMessage('');
        setStatusMessage('');
        logger.current.write('info', subsystem, 'Estado do jogo atualizado.', {
          revision: next.revision,
          characterId: next.character?.id ?? null,
        });
        return next;
      } catch (error) {
        const message = userFacingError(error);
        setErrorMessage(message);
        logger.current.write('error', subsystem, 'A operação falhou.', {
          error: message,
          stack: error instanceof Error ? error.stack : undefined,
        });
        throw error;
      }
    },
    [clock, persistProfileState, repository],
  );

  const runSafely = useCallback(async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      const message = userFacingError(error);
      setErrorMessage(message);
      logger.current.write('error', 'app', 'Ação da interface falhou.', {
        error: message,
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }, []);

  const claimMissionReward = useCallback(
    (missionId: string) => {
      void runSafely(() =>
        transact(
          (current) =>
            claimMission(current ?? createInitialGameState(), missionId, clock(), activeContent),
          'app',
        ),
      );
    },
    [activeContent, clock, runSafely, transact],
  );

  const craftRecipeAction = useCallback(
    (recipeId: string) =>
      runSafely(async () => {
        await transact((current) => {
          const state = current ?? createInitialGameState();
          if (!state.character) {
            throw new Error('Crie um personagem antes de alterar equipamentos ou construções.');
          }
          const craftId = `${state.character.id}:craft:${state.revision + 1}:${recipeId}`;
          return craftRecipe(state, activeContent, recipeId, craftId, clock());
        }, 'app');
      }),
    [activeContent, clock, runSafely, transact],
  );

  const consumeItemAction = useCallback(
    (itemId: string, mode: 'consume' | 'digest' = 'consume') =>
      runSafely(async () => {
        await transact((current) => {
          const state = current ?? createInitialGameState();
          const useId = `${state.character?.id ?? 'character'}:use:${state.revision + 1}:${mode}:${itemId}`;
          return mode === 'digest'
            ? digestOrganicMaterial(state, activeContent, itemId, useId, clock())
            : consumeItem(state, activeContent, itemId, useId, clock());
        }, 'app');
      }),
    [activeContent, clock, runSafely, transact],
  );

  const installImplantAction = useCallback(
    (implantId: string) =>
      runSafely(async () => {
        await transact((current) => {
          const game = current ?? createInitialGameState();
          if (!game.character) throw new Error('Crie um personagem antes de instalar implantes.');
          const operationId = `${game.character.id}:implant:${game.revision + 1}:${implantId}`;
          return installImplant(game, activeContent, implantId, operationId, clock());
        }, 'app');
      }),
    [activeContent, clock, runSafely, transact],
  );

  useEffect(() => {
    void refresh().catch(() => undefined);
  }, [refresh, storage]);

  useEffect(() => {
    const onForeground = () => {
      if (document.visibilityState !== 'visible') return;
      const now = clock();
      if (now - lastBackgroundRefresh.current < 900) return;
      lastBackgroundRefresh.current = now;
      void refresh().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    return () => {
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
    };
  }, [clock, refresh]);

  useEffect(() => {
    const root = document.documentElement;
    applyDeviceSettings(deviceSettings, root);
    proceduralAudio.configure({
      musicEnabled: deviceSettings.musicEnabled,
      effectsEnabled: deviceSettings.effectsEnabled,
      musicVolume: deviceSettings.musicVolume,
      effectsVolume: deviceSettings.effectsVolume,
    });
    try {
      saveDeviceSettings(deviceSettings, storage);
    } catch {
      /* local storage may be unavailable */
    }
    void configureAutomaticBackups(
      deviceSettings.backup.frequency,
      deviceSettings.backup.retention,
    ).catch((error: unknown) => {
      logger.current.write(
        'warn',
        'persistence',
        'Não foi possível atualizar o agendamento de backups.',
        { error: error instanceof Error ? error.message : String(error) },
      );
    });
    void setBackupMetadata(
      APPLICATION_VERSION,
      mods.filter((mod) => mod.enabled).map((mod) => mod.id),
    ).catch(() => undefined);
  }, [deviceSettings, mods, storage]);

  useEffect(() => attachAudioLifecycle(proceduralAudio), []);

  useEffect(() => {
    let lastSoundAt = 0;
    const onPlayerAction = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest('button,[role="button"]');
      if (!button || button.hasAttribute('disabled') || button.closest('.atelier-sound')) return;
      const now = performanceNow();
      if (now - lastSoundAt < 75) return;
      lastSoundAt = now;
      const ambient = activeContent.audioCues.get('audio:frontier-dawn');
      if (deviceSettings.musicEnabled && ambient) void proceduralAudio.startAmbientMusic(ambient);
      const cue = activeContent.audioCues.get('audio:wayfarer-step');
      if (cue) void proceduralAudio.preview(cue);
    };
    document.addEventListener('pointerup', onPlayerAction);
    return () => document.removeEventListener('pointerup', onPlayerAction);
  }, [activeContent, deviceSettings.musicEnabled]);

  useEffect(() => {
    if (!isNativeBackupAvailable() || !state || deviceSettings.backup.frequency === 'off') return;
    void setBackupSnapshot(JSON.stringify(state)).catch((error: unknown) => {
      logger.current.write(
        'warn',
        'persistence',
        'Não foi possível atualizar o estado do backup automático.',
        { error: error instanceof Error ? error.message : String(error) },
      );
    });
  }, [deviceSettings.backup.frequency, state]);

  const activeSession = useMemo(() => {
    if (!state) return undefined;
    const sessionMap = new Map(state.sessions.map((session) => [session.id, session]));
    const activeId = state.queue[0];
    const candidate = activeId ? sessionMap.get(activeId) : undefined;
    return candidate?.status === 'active' ? candidate : undefined;
  }, [state]);

  const notificationSyncSignature = JSON.stringify([
    activeSession?.id ?? null,
    activeSession?.activityId ?? null,
    activeSession?.status ?? null,
    activeSession?.startedAt ?? null,
    activeSession?.durationMs ?? null,
    state?.queue.length ?? 0,
    deviceSettings.notifications.sessionComplete,
    deviceSettings.notifications.rewards,
    deviceSettings.notifications.queueIdle,
    notificationPermissionRevision,
  ]);

  useEffect(() => {
    if (!activeSession) return undefined;
    const checkpoint = () => {
      void repository
        .transact((current) =>
          reconcileSessions(current ?? createInitialGameState(), clock(), activeContent),
        )
        .then((next) => {
          setState((previous) => {
            if (
              !previous ||
              JSON.stringify(previous.queue) !== JSON.stringify(next.queue) ||
              previous.character?.experience.total !== next.character?.experience.total
            )
              return next;
            const before = previous.sessions.find((session) => session.id === activeSession.id);
            const after = next.sessions.find((session) => session.id === activeSession.id);
            return before?.elapsedMs === after?.elapsedMs &&
              before?.lastObservedAt === after?.lastObservedAt
              ? previous
              : next;
          });
          persistProfileState(next);
        })
        .catch((error: unknown) => {
          logger.current.write(
            'error',
            'persistence',
            'Falha ao salvar o checkpoint da sessão ativa.',
            { error: error instanceof Error ? error.message : String(error) },
          );
        });
    };
    const timer = window.setInterval(checkpoint, 15_000);
    return () => window.clearInterval(timer);
  }, [activeContent, activeSession, clock, persistProfileState, repository]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (lastNotificationSync.current === notificationSyncSignature) return;
    lastNotificationSync.current = notificationSyncSignature;
    void syncSessionNotification(
      localNotificationPort,
      activeSession,
      clock(),
      {
        sessionComplete: deviceSettings.notifications.sessionComplete,
        rewards: deviceSettings.notifications.rewards,
        queueIdle: deviceSettings.notifications.queueIdle,
      },
      state?.queue.length ?? 0,
    ).catch((error: unknown) =>
      logger.current.write(
        'warn',
        'notifications',
        'Falha ao sincronizar a notificação de sessão.',
        { error: error instanceof Error ? error.message : String(error) },
      ),
    );
  }, [
    activeSession,
    clock,
    deviceSettings.notifications.queueIdle,
    deviceSettings.notifications.rewards,
    deviceSettings.notifications.sessionComplete,
    notificationPermissionRevision,
    notificationSyncSignature,
    state?.queue.length,
  ]);

  useEffect(() => {
    const previous = previousMissionState.current;
    previousMissionState.current = state;
    if (
      !Capacitor.isNativePlatform() ||
      !previous ||
      !state ||
      !deviceSettings.notifications.missions
    )
      return;
    const now = clock();
    for (const mission of activeContent.missions.values()) {
      const before = getMissionProgress(previous, mission.id, now, activeContent);
      const after = getMissionProgress(state, mission.id, now, activeContent);
      if (!before.complete && after.complete && !after.claimed) {
        let hash = 0;
        for (const char of `${after.missionId}@${after.periodKey}`)
          hash = Math.imul(hash ^ char.charCodeAt(0), 31);
        const notificationId = 8_000 + (Math.abs(hash) % 1_000_000);
        void notifyMissionReady(localNotificationPort, notificationId, mission.name, now).catch(
          (error: unknown) =>
            logger.current.write(
              'warn',
              'notifications',
              'Falha ao notificar uma missão disponível.',
              {
                missionId: mission.id,
                error: error instanceof Error ? error.message : String(error),
              },
            ),
        );
      }
    }
  }, [activeContent, clock, deviceSettings.notifications.missions, state]);

  useEffect(() => {
    const refreshTimer = window.setTimeout(() => {
      const source = isNativeBackupAvailable()
        ? listNativeBackups()
        : Promise.resolve(listLocalBackups(storage));
      void source.then(setBackups).catch(() => setBackups(listLocalBackups(storage)));
    }, 0);
    return () => window.clearTimeout(refreshTimer);
  }, [state, storage]);

  useEffect(() => {
    setLogs(
      logger.current.format({
        verbose: deviceSettings.verboseLogs,
        minimumLevel: logLevel,
        ...(logSubsystem === 'all' ? {} : { subsystem: logSubsystem }),
      }),
    );
  }, [deviceSettings.verboseLogs, errorMessage, logLevel, logSubsystem, state, statusMessage]);

  const updateSettings = (update: (current: DeviceSettings) => DeviceSettings) => {
    const next = update(deviceSettings);
    try {
      saveDeviceSettings(next, storage);
      setSettingError('');
      setErrorMessage('');
    } catch (error) {
      setSettingError(userFacingError(error));
      setErrorMessage('');
    }
    setDeviceSettings(next);
  };

  const createCharacterAction = async (characterName = name) => {
    setErrorMessage('');
    try {
      await transact((current) => {
        const base = current ?? createInitialGameState();
        const { raceId, classId } = getStarterContentIdentity(
          selectedRace,
          activeContent.classes.values().next().value,
        );
        const character = initializeBiologicalAge(
          createCharacter({
            id: makeId(),
            name: characterName.trim() || 'Aventureiro',
            raceId,
            classId,
            genderIdentity,
            extensions: createCombatActionAuthoringExtensions(
              selectedRaceAuthoringActions,
              combatActionAuthoringDrafts,
            ),
          }),
          clock(),
        );
        const next: GameState = { ...createInitialGameState(), revision: base.revision, character };
        return next;
      });
      setName('');
      setGenderIdentity('unspecified');
      setCombatActionAuthoringDrafts({});
      setTab('home');
      setSettingsOpen(false);
    } catch {
      /* Error is surfaced by transact. */
    }
  };

  const updateCharacterAction = useCallback(
    async (update: (current: Character) => Character) => {
      await transact((current) => {
        const game = current ?? createInitialGameState();
        if (!game.character)
          throw new Error('Crie um personagem antes de alterar equipamentos ou construções.');
        return { ...game, character: update(game.character) };
      }, 'nodes');
    },
    [transact],
  );

  const addSessionAction = async (selectedActivityId = activityId) => {
    try {
      await transact(
        (current) =>
          enqueueSession(
            current ?? createInitialGameState(),
            {
              id: makeId(),
              activityId: selectedActivityId,
              durationMs: Number(durationMinutes) * 60_000,
            },
            activeContent,
            clock(),
          ),
        'sessions',
      );
    } catch {
      /* Error is surfaced by transact. */
    }
  };

  const cancelSessionAction = async () => {
    try {
      await transact(
        (current) => cancelActiveSession(current ?? createInitialGameState(), clock()),
        'sessions',
      );
    } catch {
      /* Error is surfaced by transact. */
    }
  };

  const saveDurationAction = async (session: Session) => {
    try {
      await transact(
        (current) =>
          editQueuedSession(
            current ?? createInitialGameState(),
            session.id,
            {
              durationMs:
                Number(durationDrafts[session.id] ?? session.durationMs / 60_000) * 60_000,
            },
            activeContent,
            clock(),
          ),
        'sessions',
      );
      setDurationDrafts((drafts) => {
        const next = { ...drafts };
        delete next[session.id];
        return next;
      });
    } catch {
      /* Error is surfaced by transact. */
    }
  };

  const moveSessionUpAction = async (session: Session, position: number) => {
    try {
      await transact(
        (current) =>
          reorderQueuedSession(current ?? createInitialGameState(), session.id, position - 1),
        'sessions',
      );
    } catch {
      /* Error is surfaced by transact. */
    }
  };

  const activeState = state ?? createInitialGameState();
  const character = activeState.character;
  const queuedSessions = useMemo(() => {
    const sessions = new Map(activeState.sessions.map((session) => [session.id, session]));
    return activeState.queue.flatMap((sessionId) => {
      const session = sessions.get(sessionId);
      return session ? [session] : [];
    });
  }, [activeState]);

  const refreshBackups = async () => {
    const list = isNativeBackupAvailable() ? await listNativeBackups() : listLocalBackups(storage);
    setBackups(list);
    return list;
  };

  const createBackup = async () => {
    if (!state) return;
    const payload = createSaveFile(state, {
      applicationVersion: APPLICATION_VERSION,
      databaseVersion: 2,
      exportedAt: clock(),
      modDependencies: mods.filter((mod) => mod.enabled).map((mod) => mod.id),
    });
    if (isNativeBackupAvailable()) await writeNativeBackup(payload);
    else
      createLocalBackup(
        storage,
        state,
        clock(),
        deviceSettings.backup.retention,
        mods.filter((mod) => mod.enabled).map((mod) => mod.id),
      );
    await refreshBackups();
    setStatusMessage('Backup criado e validado.');
  };

  const exportSave = async () => {
    if (!state) return;
    const payload = createSaveFile(state, {
      applicationVersion: APPLICATION_VERSION,
      databaseVersion: 2,
      exportedAt: clock(),
      modDependencies: mods.filter((mod) => mod.enabled).map((mod) => mod.id),
    });
    const fileName = `eternity-realms-${character?.id ?? 'save'}.json`;
    await exportTextFile(
      fileName,
      payload,
      `Save de ${character?.name ?? 'personagem'}`,
      'application/json',
    );
    setStatusMessage('Save validado e preparado para exportação.');
  };

  const importSave = async (file: File) => {
    const parsed = parseSaveFile(await file.text());
    assertModDependenciesAvailable(parsed.metadata.modDependencies, mods);
    if (state) await createBackup();
    const next = await transact(() => parsed.gameState, 'persistence');
    persistProfileState(next);
    await refreshBackups();
    setStatusMessage(`Save importado. Formato de origem ${parsed.migratedFrom}.`);
  };

  const restoreBackup = async (id: string) => {
    const parsed = isNativeBackupAvailable()
      ? parseSaveFile(await readNativeBackup(id))
      : restoreLocalBackup(storage, id);
    if (!parsed) throw new Error('Backup não encontrado.');
    assertModDependenciesAvailable(parsed.metadata.modDependencies, mods);
    if (state) await createBackup();
    const next = await transact(() => parsed.gameState, 'persistence');
    persistProfileState(next);
    setStatusMessage('Backup restaurado após validação de integridade.');
  };

  const createCharacterFromSettings = async (newName: string) => {
    if (state?.character) persistProfileState(state);
    await createCharacterAction(newName);
    setSettingsOpen(true);
  };

  const switchCharacter = async (id: string) => {
    if (!state) return;
    persistProfileState(state);
    const profile = requireProfile(storage, id);
    await transact(() => profile, 'persistence');
    setSettingsOpen(true);
    setStatusMessage('Personagem trocado.');
  };

  const resetCharacter = async () => {
    if (!character) return;
    await createBackup();
    const reset = createInitialGameState();
    reset.character = initializeBiologicalAge(
      createCharacter({
        id: character.id,
        name: character.name,
        raceId: character.raceId,
        classId: character.classId,
      }),
      clock(),
    );
    await transact(() => reset, 'persistence');
    setStatusMessage('Progresso do personagem redefinido.');
  };

  const deleteCharacter = async () => {
    if (!character) return;
    await createBackup();
    removeProfile(storage, character.id);
    const remaining = listProfiles(storage);
    if (remaining[0]) {
      const profile = loadProfile(storage, remaining[0].id);
      await transact(() => profile ?? createInitialGameState(), 'persistence');
    } else {
      await transact(() => createInitialGameState(), 'persistence');
    }
    setProfiles(listProfiles(storage));
    setStatusMessage('Personagem excluído após a criação de um backup.');
  };

  const importMod = async (file: File) => {
    const next = importContentMod(storage, await file.text());
    const installed = loadInstalledContentState(storage, OFFICIAL_CONTENT);
    setMods(installed.mods);
    if (!suppliedContent) setContent(installed.content);
    setStatusMessage(`Mod ${next.at(-1)!.pack.manifest.name} instalado e carregado.`);
  };

  const toggleMod = (id: string, enabled: boolean) => {
    try {
      setModEnabled(storage, id, enabled);
      const installed = loadInstalledContentState(storage, OFFICIAL_CONTENT);
      setMods(installed.mods);
      if (!suppliedContent) setContent(installed.content);
      setStatusMessage(enabled ? 'Mod habilitado e carregado.' : 'Mod desabilitado.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Falha ao alterar o mod.');
      setMods(getModStatuses(storage));
    }
  };

  const removeMod = (id: string) => {
    try {
      removeInstalledMod(storage, id);
      const installed = loadInstalledContentState(storage, OFFICIAL_CONTENT);
      setMods(installed.mods);
      if (!suppliedContent) setContent(installed.content);
      setStatusMessage('Mod removido.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Falha ao remover o mod.');
    }
  };

  const debugAction = async (action: DebugAction) => {
    if (action === 'inspect') {
      setStatusMessage(
        JSON.stringify(
          {
            revision: state?.revision,
            characterId: character?.id,
            queue: state?.queue,
            sessions: state?.sessions,
            processedEventCount: state?.processedEventIds.length,
            rngSeeds: state?.combatRecords?.map((record) => record.seed) ?? [],
          },
          null,
          2,
        ),
      );
      return;
    }
    if (action === 'validate-mods') {
      const statuses = getModStatuses(storage);
      setStatusMessage(
        statuses.some((mod) => mod.error)
          ? 'Há erros no carregamento de mods.'
          : `Validação concluída: ${statuses.length} mods instalados.`,
      );
      return;
    }
    if (!state?.character)
      throw new Error('Crie um personagem antes de usar as ferramentas de desenvolvimento.');
    if (action === 'advance') {
      const future = clock() + 3_600_000;
      await transact(
        (current) => reconcileSessions(current ?? createInitialGameState(), future, activeContent),
        'sessions',
      );
      setStatusMessage('Uma hora de tempo virtual foi processada pela reconciliação de sessões.');
      return;
    }
    if (action === 'combat') {
      const combatActivity = [...activeContent.activities.values()].find(
        (activity) => activity.expeditionId,
      );
      if (!combatActivity) throw new Error('Nenhuma expedição de combate está carregada.');
      const startedAt = clock();
      const sessionId = makeId();
      await transact((current) => {
        const enqueued = enqueueSession(
          current ?? createInitialGameState(),
          { id: sessionId, activityId: combatActivity.id, durationMs: 1_000 },
          activeContent,
          startedAt,
        );
        return reconcileSessions(enqueued, startedAt + 1_000, activeContent);
      }, 'combat');
      setStatusMessage(`Simulação concluída para ${combatActivity.name}.`);
      return;
    }
    await transact(
      (current) => {
        const game = current ?? createInitialGameState();
        if (!game.character)
          throw new Error('Crie um personagem antes de usar as ferramentas de desenvolvimento.');
        if (action === 'nodes')
          return {
            ...game,
            character: unlockNodes(
              game.character,
              activeContent.nodes.map((node) => node.id),
            ),
          };
        const eventPrefix = `debug:${makeId()}`;
        const update =
          action === 'xp'
            ? awardExperience(game.character, 100, activeContent.rules, eventPrefix)
            : grantItems(game.character, { 'iron-ore': 5 }, eventPrefix);
        const events = update.events.map((event) => ({ ...event, occurredAt: clock() }));
        return {
          ...game,
          character: update.character,
          events: [...game.events, ...events],
          processedEventIds: [...game.processedEventIds, ...events.map((event) => event.id)],
        };
      },
      action === 'nodes' ? 'nodes' : 'app',
    );
    setStatusMessage(
      action === 'xp'
        ? '100 XP concedidos.'
        : action === 'nodes'
          ? 'Nós carregados desbloqueados.'
          : 'Cinco minérios adicionados.',
    );
  };

  const openChangelog = () => {
    setUnseenNotes(bundledChangelogs);
    setShowChangelog(true);
  };

  const closeChangelog = useCallback(() => {
    recordChangelogSeen(storage, APPLICATION_VERSION);
    setShowChangelog(false);
  }, [storage]);

  useLayoutEffect(() => {
    hardwareBackHandler.current = () => {
      recordPerformanceEvent('navigation.android-back', {
        showChangelog,
        settingsOpen,
        tab,
        combatView,
        activityDetail: activityDetailId !== null,
        activityCategory,
        characterView,
        missionCadence,
      });
      if (showChangelog) {
        closeChangelog();
        return true;
      }
      saveRouteScroll();
      if (settingsOpen) setSettingsOpen(false);
      else if (activityDetailId) setActivityDetailId(null);
      else if (tab === 'activities' && activityCategory !== 'all') setActivityCategory('all');
      else if (tab === 'combat' && combatView !== 'expeditions') setCombatView('expeditions');
      else if (tab === 'character' && characterView !== 'overview') setCharacterView('overview');
      else if (tab === 'missions' && missionCadence !== 'main') setMissionCadence('main');
      else if (tab !== 'home') setTab('home');
      else return false;
      return true;
    };
  }, [
    activityCategory,
    activityDetailId,
    characterView,
    closeChangelog,
    combatView,
    missionCadence,
    saveRouteScroll,
    settingsOpen,
    showChangelog,
    tab,
  ]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let removeListener: (() => Promise<void>) | undefined;
    void import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('backButton', () => {
          if (!hardwareBackHandler.current!()) void App.minimizeApp();
        }),
      )
      .then((handle) => {
        if (disposed) void handle.remove();
        else removeListener = () => handle.remove();
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      void removeListener?.();
    };
  }, []);

  const checks = async () => {
    setUpdateMessage('Verificando versões…');
    try {
      const latest = await checkLatestRelease(deviceSettings.updateChannel);
      setUpdateMessage(
        latest
          ? `${t('settings.updates.available')}: ${latest.version}${latest.preview ? ' · preview' : ''}`
          : t('settings.updates.current'),
      );
    } catch {
      setUpdateMessage(t('settings.updates.offline'));
    }
  };

  const visibleActivities = useMemo(
    () =>
      [...activeContent.activities.values()].filter(
        (activity) =>
          !activity.expeditionId &&
          (activityCategory === 'all' ||
            activityCategories
              .find((category) => category.id === activityCategory)
              ?.values.includes(activity.category as never)),
      ),
    [activeContent, activityCategory],
  );
  const combatActivityOptions = useMemo(
    () =>
      [...activeContent.activities.values()].filter((activity) => {
        if (!activity.expeditionId) return false;
        if (combatView === 'expeditions') return true;
        const expedition = activeContent.expeditions.get(activity.expeditionId);
        const expected =
          combatView === 'quests'
            ? 'quest'
            : combatView === 'dungeons'
              ? 'dungeon'
              : combatView === 'raids'
                ? 'raid'
                : null;
        return expected === null || expedition?.activityKind === expected;
      }),
    [activeContent, combatView],
  );
  const categories = useMemo(
    () =>
      Object.entries(character?.inventory ?? {})
        .filter(
          ([id, quantity]) =>
            quantity > 0 &&
            (activeContent.items.get(id)?.name ?? id)
              .toLocaleLowerCase()
              .includes(inventorySearch.toLocaleLowerCase()),
        )
        .sort((a, b) =>
          inventorySort === 'quantity'
            ? b[1] - a[1]
            : (activeContent.items.get(a[0])?.name ?? a[0]).localeCompare(
                activeContent.items.get(b[0])?.name ?? b[0],
              ),
        ),
    [activeContent.items, character?.inventory, inventorySearch, inventorySort],
  );

  const renderActivityQueue = () => (
    <section className="panel queue-panel" aria-labelledby="queue-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t('activity.progress')}</p>
          <h2 id="queue-heading">{t('activity.queue')}</h2>
        </div>
        <span className="queue-count">{queuedSessions.length} / 5</span>
      </div>
      {activeSession && (
        <SessionProgress session={activeSession} clock={clock} content={activeContent} />
      )}
      <ol className="queue-list" aria-label={t('session.queueLabel')}>
        {queuedSessions.map((session, index) =>
          session.status === 'active' ? null : (
            <li key={session.id} className="queue-item">
              <div>
                <strong>{getSessionName(session, activeContent)}</strong>
                <span>{Math.ceil(session.durationMs / 60_000)} min efetivos</span>
              </div>
              <div className="queue-actions">
                <label className="sr-only" htmlFor={`duration-${session.id}`}>
                  Duração da sessão {index + 1} em minutos
                </label>
                <input
                  id={`duration-${session.id}`}
                  type="number"
                  min="1"
                  value={
                    durationDrafts[session.id] ??
                    String((session.requestedDurationMs ?? session.durationMs) / 60_000)
                  }
                  onChange={(event) =>
                    setDurationDrafts((drafts) => ({ ...drafts, [session.id]: event.target.value }))
                  }
                />
                <button
                  className="quiet-button"
                  onClick={() => void saveDurationAction(session)}
                  type="button"
                >
                  {t('activity.saveDuration')}
                </button>
                <button
                  className="quiet-button"
                  aria-label={t('activity.moveUpPosition').replace('{position}', String(index + 1))}
                  disabled={index <= 1}
                  onClick={() => void moveSessionUpAction(session, index)}
                  type="button"
                >
                  ↑
                </button>
              </div>
            </li>
          ),
        )}
        {queuedSessions.length === 0 && <li className="empty-state">{t('activity.noQueue')}</li>}
      </ol>
      {activeSession && (
        <button className="danger-button" onClick={() => void cancelSessionAction()} type="button">
          {t('common.cancel')}
        </button>
      )}
    </section>
  );

  const activityPlanner = (options = visibleActivities) => (
    <section className="panel" aria-labelledby="activity-planner-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t('activity.action')}</p>
          <h2 id="activity-planner-heading">{t('activity.planning')}</h2>
        </div>
      </div>
      <GameSelect
        id="activity-select"
        label={t('activity.pick')}
        value={
          options.some((activity) => activity.id === activityId)
            ? activityId
            : (options[0]?.id ?? '')
        }
        options={options.map((activity) => ({ value: activity.id, label: activity.name }))}
        onChange={(value) => {
          setActivityId(value);
          const restNeed = character
            ? activeContent.races.get(character.raceId)?.racialMechanics?.restNeed
            : undefined;
          if (restNeed?.activityId === value) {
            setDurationMinutes(String(Math.ceil(restNeed.recoveryDurationMs / 60_000)));
          }
        }}
      />
      <div className="session-form">
        <label>
          {t('activity.duration')}
          <input
            type="number"
            min="1"
            max="10080"
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(event.target.value)}
          />
        </label>
        <button
          className="primary-button"
          disabled={!character || queuedSessions.length >= 5 || options.length === 0}
          onClick={() =>
            void addSessionAction(
              options.some((activity) => activity.id === activityId) ? activityId : options[0]!.id,
            )
          }
          type="button"
        >
          {t('activity.add')}
        </button>
      </div>
      {options.length === 0 && <p className="empty-state">{t('activity.emptyCategory')}</p>}
    </section>
  );

  const home = () => (
    <section className="screen-stack" aria-labelledby="home-heading">
      {!character ? (
        <section className="hero-panel onboarding-panel">
          <OrbitMark />
          <p className="eyebrow">{t('activity.vibe')}</p>
          <h1 id="home-heading">{t('app.create.heading')}</h1>
          <p>{t('app.create.description')}</p>
          <section className="race-picker" aria-labelledby="race-picker-heading">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{t('character.race')}</p>
                <h2 id="race-picker-heading">{t('app.create.race.heading')}</h2>
              </div>
              <span className="level-badge">{selectableRaces.length}</span>
            </div>
            {selectableRaces.length ? (
              <>
                <div
                  className="race-choice-grid"
                  role="group"
                  aria-label={t('app.create.race.group')}
                >
                  {selectableRaces.map((race) => (
                    <button
                      key={race.id}
                      aria-label={`${t('app.create.race.select')} ${race.name}`}
                      aria-pressed={selectedRace?.id === race.id}
                      className="race-choice-button"
                      onClick={() => setSelectedRaceId(race.id)}
                      type="button"
                    >
                      <strong>{race.name}</strong>
                      <span>{race.advantages?.[0] ?? race.description}</span>
                    </button>
                  ))}
                </div>
                {selectedRace && (
                  <div className="selected-race-summary" aria-live="polite">
                    <h3>{selectedRace.name}</h3>
                    <p>{selectedRace.description}</p>
                    {selectedRace.disadvantages?.[0] && (
                      <p>
                        <strong>{t('app.create.race.disadvantage')}</strong>{' '}
                        {selectedRace.disadvantages[0]}
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="empty-state">{t('app.create.race.empty')}</p>
            )}
          </section>
          {!!selectedRaceAuthoringActions.length && (
            <section className="authored-racial-actions" aria-label="Habilidades autorais">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Criação do personagem</p>
                  <h2>Habilidades autorais</h2>
                </div>
              </div>
              {selectedRaceAuthoringActions.map((action) => (
                <fieldset className="authored-action-fields" key={action.id}>
                  <legend>{action.name}</legend>
                  {action.description && <p>{action.description}</p>}
                  {action.authoring!.fields.map((field) => {
                    const value = getCombatActionAuthoringDraftValue(
                      action,
                      field.property,
                      combatActionAuthoringDrafts,
                    );
                    const updateValue = (nextValue: string) =>
                      setCombatActionAuthoringDrafts((current) => ({
                        ...current,
                        [action.id]: { ...current[action.id], [field.property]: nextValue },
                      }));
                    if (field.input === 'select') {
                      return (
                        <GameSelect
                          id={`authoring-${action.id}-${field.property}`}
                          key={field.property}
                          label={field.label}
                          value={value}
                          options={field.options!}
                          onChange={updateValue}
                        />
                      );
                    }
                    return (
                      <label key={field.property}>
                        {field.label}
                        {field.input === 'textarea' ? (
                          <textarea
                            aria-label={field.label}
                            rows={2}
                            required={field.required}
                            value={value}
                            onChange={(event) => updateValue(event.currentTarget.value)}
                          />
                        ) : (
                          <input
                            aria-label={field.label}
                            type={field.input === 'number' ? 'number' : 'text'}
                            min={field.input === 'number' ? 0 : undefined}
                            step={field.input === 'number' ? 1 : undefined}
                            required={field.required}
                            value={value}
                            onChange={(event) => updateValue(event.currentTarget.value)}
                          />
                        )}
                      </label>
                    );
                  })}
                </fieldset>
              ))}
            </section>
          )}
          <label htmlFor="character-name">{t('app.create.name')}</label>
          <GameSelect
            id="character-gender-identity"
            label={t('character.genderIdentity')}
            value={genderIdentity}
            options={[
              { value: 'woman', label: t('character.genderIdentity.woman') },
              { value: 'man', label: t('character.genderIdentity.man') },
              { value: 'nonbinary', label: t('character.genderIdentity.nonbinary') },
              { value: 'unspecified', label: t('character.genderIdentity.unspecified') },
            ]}
            onChange={(value) => setGenderIdentity(value as CharacterGenderIdentity)}
          />
          <input
            id="character-name"
            autoComplete="off"
            maxLength={48}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('app.namePlaceholder')}
          />
          <button
            className="primary-button"
            onClick={() => void createCharacterAction()}
            disabled={
              !selectedRace ||
              activeContent.classes.size === 0 ||
              !areCombatActionAuthoringDraftsValid(
                selectedRaceAuthoringActions,
                combatActionAuthoringDrafts,
              )
            }
            type="button"
          >
            {t('app.create.submit')}
          </button>
        </section>
      ) : (
        <>
          <section className="hero-panel home-hero" aria-labelledby="home-heading">
            <div className="hero-art">
              <OrbitMark />
              <RouteSigil className="hero-brand-sigil" />
            </div>
            <div className="hero-content">
              <p className="eyebrow">{t('home.greeting')}</p>
              <h1 id="home-heading">{character.name}</h1>
              <p className="muted">
                {activeContent.races.get(character.raceId)?.name ?? character.raceId} ·{' '}
                {activeContent.classes.get(character.classId)?.name ?? character.classId}
              </p>
              <div className="level-badge">
                <strong>
                  {t('common.level')} {character.level}
                </strong>
                <span>
                  {character.experience.current} / {activeContent.rules.experiencePerLevel} XP
                </span>
              </div>
              <div
                className="arcane-progress"
                role="progressbar"
                aria-label={t('character.levelProgress')}
                aria-valuemin={0}
                aria-valuemax={activeContent.rules.experiencePerLevel}
                aria-valuenow={character.experience.current}
              >
                <svg viewBox="0 0 100 8" preserveAspectRatio="none">
                  <rect x="0" y="1" width="100" height="6" rx="3" />
                  <rect
                    className="progress-fill"
                    x="0"
                    y="1"
                    width={`${Math.min(100, (character.experience.current / activeContent.rules.experiencePerLevel) * 100)}%`}
                    height="6"
                    rx="3"
                  />
                </svg>
              </div>
            </div>
            <div className="hero-rune">
              ER<span>✦</span>
            </div>
          </section>
          {activeSession ? (
            <section className="panel active-session-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{t('home.active')}</p>
                  <h2>
                    {activeContent.activities.get(activeSession.activityId)?.name ??
                      activeSession.activityId}
                  </h2>
                </div>
                <button
                  className="quiet-button"
                  onClick={() =>
                    setTab(
                      activeContent.activities.get(activeSession.activityId)?.expeditionId
                        ? 'combat'
                        : 'activities',
                    )
                  }
                  type="button"
                >
                  {t('character.activityOpen')}
                </button>
              </div>
              <SessionProgress session={activeSession} clock={clock} content={activeContent} />
            </section>
          ) : (
            <section className="panel idle-panel">
              <p className="eyebrow">{t('home.nextChapter')}</p>
              <h2>{t('home.idle')}</h2>
              <button className="primary-button" onClick={() => setTab('activities')} type="button">
                {t('home.open.activities')}
              </button>
            </section>
          )}
          <div className="home-grid">
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{t('home.queue')}</p>
                  <h2>{t('home.universalQueue')}</h2>
                </div>
                <button className="quiet-button" onClick={() => setTab('activities')} type="button">
                  {t('character.nextQueue')}
                </button>
              </div>
              <ol className="compact-queue">
                {queuedSessions.slice(0, 4).map((session, index) => (
                  <li key={session.id}>
                    <span className="queue-index">0{index + 1}</span>
                    <span>
                      {activeContent.activities.get(session.activityId)?.name ?? session.activityId}
                    </span>
                    <span>
                      {session.status === 'active'
                        ? '●'
                        : `${Math.ceil(session.durationMs / 60_000)} min`}
                    </span>
                  </li>
                ))}
              </ol>
              {queuedSessions.length === 0 && (
                <p className="empty-state">{t('home.empty.queue')}</p>
              )}
            </section>
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{t('home.recent')}</p>
                  <h2>{t('home.recentTitle')}</h2>
                </div>
              </div>
              <ul className="recent-events">
                {activeState.events
                  .filter(
                    (event) =>
                      event.type === 'item.acquired' ||
                      event.type === 'reward.granted' ||
                      event.type === 'experience.gained' ||
                      event.type === 'attribute.increased',
                  )
                  .slice(-4)
                  .reverse()
                  .map((event) => (
                    <li key={event.id}>
                      <span>
                        {event.type === 'item.acquired'
                          ? (activeContent.items.get(event.itemId)?.name ?? event.itemId)
                          : event.type === 'experience.gained'
                            ? `+${event.amount} XP`
                            : event.type === 'attribute.increased'
                              ? `+${event.amount.toLocaleString('pt-BR')} ${localizedStatLabel(event.attributeId.slice(event.attributeId.lastIndexOf(':') + 1))}`
                              : 'Sessão concluída'}
                      </span>
                      <time dateTime={new Date(event.occurredAt).toISOString()}>
                        {new Date(event.occurredAt).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </li>
                  ))}
              </ul>
              {!activeState.events.some(
                (event) =>
                  event.type === 'item.acquired' ||
                  event.type === 'reward.granted' ||
                  event.type === 'experience.gained' ||
                  event.type === 'attribute.increased',
              ) && <p className="empty-state">{t('home.nextAchievements')}</p>}
            </section>
          </div>
          <div className="quick-actions">
            <button className="arcane-action" onClick={() => setTab('combat')} type="button">
              <Icon name="sword" />
              <span>{t('home.open.combat')}</span>
            </button>
            <button className="arcane-action" onClick={() => setTab('character')} type="button">
              <Icon name="person" />
              <span>{t('home.open.character')}</span>
            </button>
            <button className="arcane-action" onClick={() => setTab('missions')} type="button">
              <Icon name="scroll" />
              <span>{t('home.missionsShortcut')}</span>
            </button>
          </div>
        </>
      )}
    </section>
  );

  const activities = () => {
    const selectedActivity = activityDetailId
      ? activeContent.activities.get(activityDetailId)
      : undefined;
    const completedSessions = selectedActivity
      ? activeState.sessions.filter(
          (session) => session.activityId === selectedActivity.id && session.status === 'completed',
        )
      : [];
    const pendingSessions = selectedActivity
      ? queuedSessions.filter((session) => session.activityId === selectedActivity.id)
      : [];
    const reward = selectedActivity
      ? activeContent.rewards.get(selectedActivity.rewardId)
      : undefined;
    const relatedSkills = selectedActivity
      ? [...activeContent.skills.values()].filter((skill) =>
          skill.activityIds.includes(selectedActivity.id),
        )
      : [];

    if (activityCategory === 'market') {
      return character ? (
        <MarketPanel
          character={character}
          content={activeContent}
          clock={clock}
          updateCharacter={updateCharacterAction}
        />
      ) : (
        <section className="panel empty-state">{t('character.noCharacter')}</section>
      );
    }

    if (selectedActivity) {
      return (
        <section className="screen-stack" aria-labelledby="activity-detail-heading">
          <button
            className="quiet-button back-button"
            onClick={() => setActivityDetailId(null)}
            type="button"
          >
            {t('activity.backToList')}
          </button>
          <article className="hero-panel activity-detail-panel">
            <div className="activity-sigil" aria-hidden="true">
              <Icon name="spark" />
            </div>
            <p className="eyebrow">
              {activityCategories.find((category) =>
                category.values.includes(selectedActivity.category as never),
              )?.label ?? t('activity.category.fallback')}
            </p>
            <h1 id="activity-detail-heading">{selectedActivity.name}</h1>
            <p>{selectedActivity.description}</p>
            {selectedActivity.moralAlignment && (
              <p className="muted">
                Alinhamento moral:{' '}
                {selectedActivity.moralAlignment === 'evil'
                  ? 'maligno'
                  : selectedActivity.moralAlignment === 'good'
                    ? 'benigno'
                    : 'neutro'}
                .
              </p>
            )}
            <div className="activity-progress-summary">
              <div>
                <strong>{completedSessions.length}</strong>
                <span>{t('activity.completedCycles')}</span>
              </div>
              <div>
                <strong>{pendingSessions.length}</strong>
                <span>{t('activity.pendingCycles')}</span>
              </div>
              <div>
                <strong>
                  {Math.floor(
                    completedSessions.reduce((total, session) => total + session.durationMs, 0) /
                      60_000,
                  )}{' '}
                  {t('common.minutes')}
                </strong>
                <span>{t('activity.completedTime')}</span>
              </div>
            </div>
          </article>
          <section className="panel activity-benefits-panel">
            <h2>{t('activity.benefits')}</h2>
            {reward ? (
              <>
                {reward.description && <p>{reward.description}</p>}
                <div className="benefit-tags">
                  {reward.experience > 0 && <span>+{reward.experience} XP</span>}
                  {reward.items.map((item) => (
                    <span key={item.itemId}>
                      {activeContent.items.get(item.itemId)?.name ?? item.itemId} ×{item.quantity}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <p>{t('activity.noBenefits')}</p>
            )}
            <h3>{t('activity.skillsImproved')}</h3>
            {relatedSkills.length ? (
              <ul className="activity-skill-list">
                {relatedSkills.map((skill) => (
                  <li key={skill.id}>
                    <strong>{skill.name}</strong>
                    <span>{skill.description}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t('activity.noRelatedSkills')}</p>
            )}
          </section>
          <section className="panel">
            <h2>{t('activity.requirementsHeading')}</h2>
            <p>{t('activity.requirements')}</p>
            {selectedActivity.languageRequirements && (
              <ul>
                {!!selectedActivity.languageRequirements.understands?.length && (
                  <li>
                    Compreensão:{' '}
                    {selectedActivity.languageRequirements.understands
                      .map(
                        (languageId) => activeContent.languages.get(languageId)?.name ?? languageId,
                      )
                      .join(', ')}
                    .
                  </li>
                )}
                {!!selectedActivity.languageRequirements.speaks?.length && (
                  <li>
                    Fala:{' '}
                    {selectedActivity.languageRequirements.speaks
                      .map(
                        (languageId) => activeContent.languages.get(languageId)?.name ?? languageId,
                      )
                      .join(', ')}
                    .
                  </li>
                )}
              </ul>
            )}
          </section>
          {activityPlanner([selectedActivity])}
          {renderActivityQueue()}
        </section>
      );
    }

    return (
      <section className="screen-stack" aria-labelledby="activities-heading">
        <div className="screen-intro">
          <p className="eyebrow">{t('activity.routine')}</p>
          <h1 id="activities-heading">{t('activity.heading')}</h1>
          <p>{t('activity.description')}</p>
        </div>
        <div className="category-rail" role="group" aria-label={t('activity.categoryLabel')}>
          {activityCategories.map((category) => (
            <button
              key={category.id}
              className="category-chip"
              type="button"
              aria-pressed={activityCategory === category.id}
              onClick={() => setActivityCategory(category.id)}
            >
              {category.label}
            </button>
          ))}
        </div>
        <section className="activity-grid" aria-label={t('activity.available')}>
          {visibleActivities.map((activity) => {
            const reward = activeContent.rewards.get(activity.rewardId);
            const activityAccessError = character
              ? getActivityAccessError(character, activity, activeContent, clock())
              : undefined;
            const relatedSkills = [...activeContent.skills.values()].filter((skill) =>
              skill.activityIds.includes(activity.id),
            );
            return (
              <article className="activity-card" key={activity.id}>
                <div className="activity-sigil">
                  <Icon name="spark" />
                </div>
                <p className="eyebrow">
                  {activityCategories.find((category) =>
                    category.values.includes(activity.category as never),
                  )?.label ?? t('activity.category.fallback')}
                </p>
                <h2>{activity.name}</h2>
                <p>{activity.description}</p>
                <div className="benefit-tags">
                  {reward?.experience ? <span>+{reward.experience} XP</span> : null}
                  {reward?.items.map((item) => (
                    <span key={item.itemId}>
                      {activeContent.items.get(item.itemId)?.name ?? item.itemId} ×{item.quantity}
                    </span>
                  ))}
                  {relatedSkills.map((skill) => (
                    <span key={skill.id}>{skill.name}</span>
                  ))}
                </div>
                <small className="muted">
                  {activityAccessError
                    ? `Bloqueada: ${activityAccessError}`
                    : t('activity.requirements')}
                </small>
                <button
                  className="quiet-button"
                  onClick={() => {
                    setActivityDetailId(activity.id);
                    setActivityId(activity.id);
                    const restNeed = character
                      ? activeContent.races.get(character.raceId)?.racialMechanics?.restNeed
                      : undefined;
                    if (restNeed?.activityId === activity.id) {
                      setDurationMinutes(String(Math.ceil(restNeed.recoveryDurationMs / 60_000)));
                    }
                  }}
                  type="button"
                >
                  {t('activity.openDetails')}
                </button>
                <button
                  className="quiet-button"
                  disabled={
                    !character || queuedSessions.length >= 5 || Boolean(activityAccessError)
                  }
                  onClick={() => void addSessionAction(activity.id)}
                  type="button"
                >
                  {t('activity.addQueue')}
                </button>
              </article>
            );
          })}
          {visibleActivities.length === 0 && (
            <article className="panel empty-state">{t('activity.empty')}</article>
          )}
        </section>
        {activityPlanner()}
        {renderActivityQueue()}
      </section>
    );
  };

  const combat = () => (
    <section className="screen-stack" aria-labelledby="combat-heading">
      <div className="screen-intro">
        <p className="eyebrow">{t('combat.exploration')}</p>
        <h1 id="combat-heading">{t('combat.heading')}</h1>
        <p>{t('combat.description')}</p>
      </div>
      <div className="subnav-rail" role="tablist" aria-label={t('combat.areas')}>
        {combatNavigation.map((entry) => (
          <button
            key={entry.id}
            role="tab"
            aria-selected={combatView === entry.id}
            className="subnav-button"
            type="button"
            onClick={() => setCombatView(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {combatView === 'expeditions' ||
      combatView === 'quests' ||
      combatView === 'dungeons' ||
      combatView === 'raids' ? (
        <>
          <PhaseTwoPanels
            state={activeState}
            content={activeContent}
            clock={clock}
            updateCharacter={updateCharacterAction}
            onCraft={craftRecipeAction}
            view="expeditions"
            expeditionKind={
              combatView === 'quests'
                ? 'quest'
                : combatView === 'dungeons'
                  ? 'dungeon'
                  : combatView === 'raids'
                    ? 'raid'
                    : undefined
            }
          />
          {activityPlanner(combatActivityOptions)}
        </>
      ) : combatView === 'bestiary' ? (
        <PhaseTwoPanels
          state={activeState}
          content={activeContent}
          clock={clock}
          updateCharacter={updateCharacterAction}
          onCraft={craftRecipeAction}
          view="bestiary"
        />
      ) : combatView === 'arena' ? (
        <PhaseTwoPanels
          state={activeState}
          content={activeContent}
          clock={clock}
          updateCharacter={updateCharacterAction}
          onCraft={craftRecipeAction}
          view="arena"
        />
      ) : (
        <PhaseTwoPanels
          state={activeState}
          content={activeContent}
          clock={clock}
          updateCharacter={updateCharacterAction}
          onCraft={craftRecipeAction}
          view="records"
        />
      )}
    </section>
  );

  const missions = () => {
    const visibleMissions = [...activeContent.missions.values()].filter(
      (mission) => mission.cadence === missionCadence,
    );
    return (
      <section className="screen-stack" aria-labelledby="missions-heading">
        <div className="screen-intro">
          <p className="eyebrow">{t('missions.objectives')}</p>
          <h1 id="missions-heading">{t('missions.heading')}</h1>
          <p>{t('missions.description')}</p>
        </div>
        <div className="subnav-rail" role="tablist" aria-label={t('missions.periodLabel')}>
          {(['main', 'secondary', 'daily', 'weekly'] as const).map((cadence) => (
            <button
              key={cadence}
              role="tab"
              aria-selected={missionCadence === cadence}
              className="subnav-button"
              type="button"
              onClick={() => setMissionCadence(cadence)}
            >
              {t(`missions.${cadence}`)}
            </button>
          ))}
        </div>
        {visibleMissions.map((mission) => {
          const progress = getMissionProgress(activeState, mission.id, clock(), activeContent);
          return (
            <article className="panel mission-card" key={mission.id}>
              <div className="mission-emblem">
                <Icon name="scroll" />
              </div>
              <div>
                <p className="eyebrow">{t(`missions.${missionCadence}`)}</p>
                <h2>{mission.name}</h2>
                <p>{mission.description}</p>
                <div
                  className="arcane-progress"
                  role="progressbar"
                  aria-label={t('missions.progress')}
                  aria-valuemin={0}
                  aria-valuemax={progress.target}
                  aria-valuenow={progress.progress}
                >
                  <svg viewBox="0 0 100 8" preserveAspectRatio="none">
                    <rect x="0" y="1" width="100" height="6" rx="3" />
                    <rect
                      className="progress-fill"
                      x="0"
                      y="1"
                      width={`${(progress.progress / progress.target) * 100}%`}
                      height="6"
                      rx="3"
                    />
                  </svg>
                </div>
                <p className="muted">
                  {t('missions.progress')}: {progress.progress} / {progress.target}
                </p>
                {progress.lockedReason && <p className="muted">{progress.lockedReason}</p>}
                <div className="benefit-tags">
                  {mission.reward.experience > 0 && <span>+{mission.reward.experience} XP</span>}
                  {Object.entries(mission.reward.items).map(([id, quantity]) => (
                    <span key={id}>
                      {activeContent.items.get(id)?.name ?? id} ×{quantity}
                    </span>
                  ))}
                  {Object.entries(mission.reward.currencies ?? {}).map(([currency, amount]) => (
                    <span key={currency}>
                      +{amount} {currency}
                    </span>
                  ))}
                </div>
              </div>
              <button
                className={
                  progress.complete && !progress.claimed
                    ? 'primary-button reward-button'
                    : 'quiet-button'
                }
                disabled={!progress.available || !progress.complete || progress.claimed}
                onClick={() => claimMissionReward(mission.id)}
                type="button"
              >
                {progress.claimed
                  ? t('missions.claimed')
                  : progress.complete
                    ? t('missions.claim')
                    : t('missions.notReady')}
              </button>
            </article>
          );
        })}
        {visibleMissions.length === 0 && (
          <p className="panel empty-state">{t('missions.noContent')}</p>
        )}
      </section>
    );
  };

  const characterScreen = () => {
    if (!character)
      return (
        <section className="screen-stack">
          <div className="panel">
            <h1>{t('character.heading')}</h1>
            <p>{t('character.noCharacter')}</p>
          </div>
        </section>
      );
    const slots: Array<{ id: EquipmentSlot; label: string }> = [
      { id: 'head', label: t('equipment.head') },
      { id: 'chest', label: t('equipment.chest') },
      { id: 'legs', label: t('equipment.legs') },
      { id: 'hands', label: t('equipment.hands') },
      { id: 'feet', label: t('equipment.feet') },
      { id: 'primary', label: t('equipment.primary') },
      { id: 'secondary', label: t('equipment.secondary') },
    ];
    const implantCatalog = getAllImplantDefinitions(activeContent);
    const installedImplants = getInstalledImplants(character, activeContent);
    const installedImplantIds = new Set(installedImplants.map((implant) => implant.id));
    const brokenImplantIds = new Set(getBrokenImplantIds(character));
    const implantCapacity = getImplantCapacity(character);
    const implantLoad = getAlchemicalLoad(character, activeContent);
    const manaAffinityDefinitions = activeContent.energies.get('energy:mana')?.affinities ?? [];
    const auraDefinition = activeContent.energies.get('energy:aura');
    const selectedManaAffinities = character.energy.affinities ?? [];
    const activeEnergyDefinition = activeContent.energies.get(
      `energy:${character.energy.affinity}`,
    );
    const activeRace = activeContent.races.get(character.raceId);
    const effectiveRacialMechanics = activeRace
      ? getEffectiveRacialMechanics(character, activeRace)
      : undefined;
    const racialStatusImmunityLabels = activeRace
      ? [
          ...(effectiveRacialMechanics?.statusImmunities ?? []).map(
            (id) => activeContent.effects.get(id)?.name ?? id,
          ),
          ...(effectiveRacialMechanics?.statusImmunityCategories ?? []).map((category) =>
            category === 'disease' ? 'Doenças' : `Categoria ${category}`,
          ),
        ]
      : [];
    const biologicalAgeYears = getBiologicalAgeYears(character, activeRace, clock());
    const biologicalAgeRate = activeRace?.racialMechanics?.biologicalAgeRateMultiplier ?? 1;
    const racialLanguageCapabilities = activeRace?.racialMechanics?.languageCapabilities;
    const learnedAdditionalLanguageId = getLearnedAdditionalRacialLanguage(character, activeRace);
    const learnableAdditionalLanguages = getLearnableAdditionalRacialLanguages(
      character,
      activeRace,
      activeContent.languages.values(),
    );
    const racialLanguageName = (languageId: string) =>
      activeContent.languages.get(languageId)?.name ?? languageId;
    const excludedUnderstandingLanguages = (racialLanguageCapabilities?.understandsExcept ?? [])
      .filter((languageId) => languageId !== learnedAdditionalLanguageId)
      .map(racialLanguageName);
    const excludedSpokenLanguages = (racialLanguageCapabilities?.speaksExcept ?? [])
      .filter((languageId) => languageId !== learnedAdditionalLanguageId)
      .map(racialLanguageName);
    const explicitlyUnderstoodLanguages = [
      ...(racialLanguageCapabilities?.understands ?? []),
      ...(learnedAdditionalLanguageId ? [learnedAdditionalLanguageId] : []),
    ];
    const explicitlySpokenLanguages = [
      ...(racialLanguageCapabilities?.speaks ?? []),
      ...(learnedAdditionalLanguageId ? [learnedAdditionalLanguageId] : []),
    ];
    const racialCombatPreferences = activeRace?.racialMechanics?.combatPreferences ?? [];
    const racialPreferenceOptions = new Map(
      racialCombatPreferences.map((preference) => [
        preference.id,
        getRacialPreferenceOptions(
          preference,
          activeContent.effects.values(),
          activeContent.enemies.values(),
        ),
      ]),
    );
    const activeTraversalCapabilities = getCharacterTraversalCapabilities(character, activeContent);
    const racialProgressionLocked = isCharacterProgressionLocked(character);
    const racialRequirementMultiplier = getSkillAndTechniqueRequirementMultiplier(
      character,
      activeContent.systems,
      activeContent.energies.get('energy:unaffiliated'),
    );
    const racialElementChoiceRequiredLevel =
      activeRace?.racialMechanics?.elementChoiceRequiredLevel === undefined
        ? undefined
        : Math.floor(
            activeRace.racialMechanics.elementChoiceRequiredLevel * racialRequirementMultiplier,
          );
    const persistentCombatEffects = getPersistentCombatEffects(character, clock());
    const pendingCombatStartEffects = getPendingCombatStartEffects(character);
    const activeRacialActions = activeRace?.combatActions ?? [];
    const authoredRacialActions = activeRacialActions.filter(({ authoring }) => authoring);
    const racialActionPriority = activeRace
      ? getRacialCombatActionPriority(character, activeRace)
      : [];
    const controlledVampires = loadControlledCombatants(
      character.extensions.controlledEntities,
    ).filter(({ speciesId }) => speciesId === 'vampire');
    const racialForms = activeRace ? getAvailableRacialForms(character, activeRace) : [];
    const racialAppearance =
      typeof character.extensions.racialAppearance === 'string'
        ? character.extensions.racialAppearance
        : '';
    const racialNeedPenalties = activeRace
      ? getRacialNeedPenalties(character, activeRace)
      : { suppressedPowerIds: [], attributeMultiplier: 1 };
    const racialNeedStatusEffects = activeRace
      ? getRacialNeedStatusEffects(character, activeRace)
      : [];
    const racialRestNeed = activeRace?.racialMechanics?.restNeed;
    const racialRestState = activeRace ? getRacialRestState(character, activeRace) : undefined;
    const racialConsciousnessShutdown = activeRace
      ? getRacialConsciousnessShutdown(character, activeRace)
      : undefined;
    const racialRestStatusEffects = activeRace
      ? getRacialRestStatusEffects(character, activeRace)
      : [];
    const racialTransitionProgress = activeRace
      ? getRacialTransitionProgress(character, activeRace)
      : [];
    const deactivatedRacialFeatureIds = new Set(
      activeRace ? getDeactivatedRacialFeatureIds(character, activeRace) : [],
    );
    const racialRestDeadline =
      racialRestState && racialRestNeed
        ? racialRestState.restedAt + racialRestNeed.graceDurationMs
        : undefined;
    const racialRestGracePassed =
      racialRestState !== undefined &&
      racialRestDeadline !== undefined &&
      racialRestState.observedAt > racialRestDeadline;
    const racialAttributeChoices = activeRace
      ? getRacialAttributeChoices(character, activeRace)
      : [];
    const racialPermanentEffectMilestones = activeRace
      ? getRacialPermanentEffectMilestones(character, activeRace)
      : [];
    const activeRacialFormId = character.racialForm ?? activeRace?.racialMechanics?.defaultFormId;
    const selectedRacialForm = racialForms.find((form) => form.id === activeRacialFormId);
    const racialAnchorRegions = [...activeContent.regions.values()].sort((left, right) =>
      left.name.localeCompare(right.name, 'pt-BR'),
    );
    const selectedRacialAnchorRegion = racialAnchorRegions.find(
      (region) => region.id === character.racialAnchorRegionId,
    );
    const racialTeleportConfig = activeRace?.racialMechanics?.globalTeleport;
    const racialTeleportMasks = activeRace
      ? getActiveRacialTeleportMasks(character, activeRace, clock())
      : [];
    const racialTeleportMaskItemCount = racialTeleportConfig
      ? (character.inventory[racialTeleportConfig.maskItemId] ?? 0)
      : 0;
    const racialElementChoices = activeRace?.racialMechanics?.elementChoices ?? [];
    const racialElementEnergyPath = activeRace?.racialMechanics?.elementChoiceRequiresEnergyPath;
    const racialElementUsesPathAffinity =
      racialElementEnergyPath !== undefined &&
      character.energy.affinity === racialElementEnergyPath;
    const displayedRacialElementChoices = racialElementUsesPathAffinity
      ? racialElementChoices.filter(({ id }) => character.energy.affinities?.includes(id))
      : racialElementChoices;
    const racialElementLocked =
      activeRace?.racialMechanics?.elementChoiceLocksAfterSet === true &&
      !racialElementUsesPathAffinity &&
      character.racialElement !== undefined;
    const racialElementInstruction =
      activeRace?.racialMechanics?.elementChoiceInstruction ??
      (racialElementEnergyPath
        ? `A escolha de elemento acompanha afinidades de ${racialElementEnergyPath} quando esse caminho está ativo.`
        : 'O elemento selecionado participa das interações elementais em combate.');
    const racialDerivedTechniques = activeRace?.racialMechanics?.derivedTechniques ?? [];
    const racialTechniqueLibrary = activeRace?.racialMechanics?.techniqueLibrary;
    const racialTechniqueLibraryEnergy = racialTechniqueLibrary
      ? activeContent.energies.get(`energy:${racialTechniqueLibrary.energyPath}`)
      : undefined;
    const racialTagDetails = (activeRace?.combatTags ?? [])
      .map((tagId) => activeContent.enemyTags.get(tagId))
      .filter((tag): tag is NonNullable<typeof tag> => Boolean(tag));
    const availableEnergyTechniques = activeEnergyDefinition
      ? getAvailableEnergyTechniques(
          character,
          activeEnergyDefinition,
          activeContent.systems,
          activeContent.energies.get('energy:unaffiliated'),
        )
      : [];
    const availableTechniqueIds = new Set(availableEnergyTechniques.map(({ id }) => id));
    const auraRealm = auraDefinition ? getAuraRealm(character, auraDefinition) : undefined;
    const auraBenefits = getAuraBenefits(character, auraDefinition);
    const auraNextRealm = auraDefinition?.realms
      ?.filter((realm) => realm.minimumChi > (character.attributes.energetic.chi ?? 0))
      .sort((left, right) => left.minimumChi - right.minimumChi)[0];
    const auraChiRemaining = auraNextRealm
      ? Math.max(0, auraNextRealm.minimumChi - (character.attributes.energetic.chi ?? 0))
      : 0;
    const auraNextRealmBenefits = describeNextAuraRealmBenefits(auraNextRealm, auraRealm);
    const auraFeats = character.energy.auraFeats ?? {};
    const canUnlockSuperego =
      (character.attributes.energetic.chi ?? 0) >= 50_000 &&
      auraFeats.illuminatedVictory === true &&
      (auraFeats.egoDuels ?? 0) >= 21 &&
      auraFeats.strongerManaVictory === true;
    const prodigyBenefits = getProdigyBenefits(character, activeContent.systems);
    const prodigyArchetypes: Array<{ id: ProdigyArchetype; name: string; benefit: string }> = [
      { id: 'intellectual', name: 'Intelectual', benefit: '+50% de XP de habilidades' },
      { id: 'emitter', name: 'Emissor', benefit: 'custos de energia pela metade' },
      { id: 'physical', name: 'Físico', benefit: '+20% de atributos físicos em combate' },
    ];
    const wallet = character.extensions.wallet;
    const fragmentBalance =
      typeof wallet === 'object' && wallet !== null && 'fragments' in wallet
        ? Number((wallet as Record<string, unknown>).fragments ?? 0)
        : 0;
    return (
      <section className="screen-stack" aria-labelledby="character-heading">
        <div className="screen-intro">
          <p className="eyebrow">{t('character.sheet')}</p>
          <h1 id="character-heading">{character.name}</h1>
          <p>
            {activeContent.races.get(character.raceId)?.name ?? character.raceId} ·{' '}
            {activeContent.classes.get(character.classId)?.name ?? character.classId} · Nível{' '}
            {character.level}
          </p>
        </div>
        <div className="subnav-rail" role="tablist" aria-label={t('character.sections')}>
          {characterNavigation.map((entry) => (
            <button
              key={entry.id}
              role="tab"
              aria-selected={characterView === entry.id}
              className="subnav-button"
              type="button"
              onClick={() => setCharacterView(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {characterView === 'overview' ? (
          <>
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{t('character.sheet')}</p>
                  <h2>{t('character.genderIdentity')}</h2>
                </div>
              </div>
              <GameSelect
                id="saved-character-gender-identity"
                label={t('character.genderIdentity')}
                value={character.genderIdentity ?? 'unspecified'}
                options={[
                  { value: 'woman', label: t('character.genderIdentity.woman') },
                  { value: 'man', label: t('character.genderIdentity.man') },
                  { value: 'nonbinary', label: t('character.genderIdentity.nonbinary') },
                  { value: 'unspecified', label: t('character.genderIdentity.unspecified') },
                ]}
                onChange={(value) =>
                  void runSafely(() =>
                    updateCharacterAction((current) => ({
                      ...current,
                      genderIdentity: value as CharacterGenderIdentity,
                    })),
                  )
                }
              />
            </section>
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{t('character.attributes')}</p>
                  <h2>{t('character.capabilities')}</h2>
                </div>
                <span className="level-badge">
                  {t('common.level')} {character.level}
                </span>
              </div>
              <div className="attribute-grid">
                {Object.entries(character.attributes.physical).map(([key, value]) => (
                  <div className="attribute-cell" key={key}>
                    <span>{localizedStatLabel(key)}</span>
                    <strong>{value}</strong>
                    <button
                      className="quiet-button"
                      type="button"
                      aria-label={`Aumentar ${localizedStatLabel(key)}`}
                      disabled={
                        Number(character.extensions.attributePoints ?? 0) < 1 ||
                        racialProgressionLocked
                      }
                      onClick={() =>
                        void updateCharacterAction((current) =>
                          spendAttributePoint(current, `physical:${key}`),
                        )
                      }
                    >
                      +1
                    </button>
                  </div>
                ))}
                {Object.entries(character.attributes.energetic).map(([key, value]) => (
                  <div className="attribute-cell" key={key}>
                    <span>{localizedStatLabel(key)}</span>
                    <strong>{value}</strong>
                    {key === 'chi' && (
                      <small className="muted">{t('character.chiTrainingOnly')}</small>
                    )}
                    {character.energy.affinity === 'aura' &&
                      (key === 'mana' || key === 'spirit') && (
                        <small className="muted">{t('character.manaRequiresManaPath')}</small>
                      )}
                    <button
                      className="quiet-button"
                      type="button"
                      aria-label={`Aumentar ${localizedStatLabel(key)}`}
                      disabled={
                        Number(character.extensions.attributePoints ?? 0) < 1 ||
                        racialProgressionLocked ||
                        key === 'chi' ||
                        character.energy.affinity === 'unaffiliated' ||
                        (character.energy.affinity === 'aura' &&
                          (key === 'mana' || key === 'spirit'))
                      }
                      onClick={() =>
                        void updateCharacterAction((current) =>
                          spendAttributePoint(current, `energy:${key}`),
                        )
                      }
                    >
                      +1
                    </button>
                  </div>
                ))}
              </div>
              <p className="muted">
                Pontos de atributo disponíveis: {Number(character.extensions.attributePoints ?? 0)}
              </p>
            </section>
            <div className="character-detail-grid">
              <section className="panel">
                <p className="eyebrow">{t('character.race')}</p>
                <h2>{activeRace?.name ?? character.raceId}</h2>
                <p>{activeRace?.description ?? 'Raça carregada no save.'}</p>
                <p className="muted">
                  Idade biológica: {biologicalAgeYears} anos
                  {biologicalAgeRate === 0
                    ? ' · Envelhecimento impedido pelo Elixir Dourado.'
                    : biologicalAgeRate !== 1
                      ? ` · Ritmo ×${biologicalAgeRate}.`
                      : '.'}
                </p>
                {activeRace?.id === 'ghost' && (
                  <fieldset className="energy-choice-group racial-form-picker">
                    <legend>Vínculo espiritual</legend>
                    <p className="muted">
                      {selectedRacialAnchorRegion
                        ? `Vínculo escolhido: ${selectedRacialAnchorRegion.name}. Fora dessa região, o Rancor mantém Frágil Potência 4/Duração 1 durante o combate.`
                        : 'Escolha a região em que o Fantasma está vinculado. Em qualquer outra região, o Rancor aplica Frágil Potência 4/Duração 1 durante o combate.'}{' '}
                      Toque na região ativa para remover o vínculo.
                    </p>
                    <div className="category-rail">
                      {racialAnchorRegions.map((region) => (
                        <button
                          className="category-chip"
                          type="button"
                          key={region.id}
                          aria-pressed={character.racialAnchorRegionId === region.id}
                          onClick={() =>
                            void runSafely(() =>
                              updateCharacterAction((current) =>
                                selectRacialAnchorRegion(
                                  current,
                                  current.racialAnchorRegionId === region.id
                                    ? undefined
                                    : region.id,
                                  new Set(activeContent.regions.keys()),
                                ),
                              ),
                            )
                          }
                        >
                          {region.name}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}
                {activeRace && racialTeleportConfig && (
                  <fieldset className="energy-choice-group racial-form-picker">
                    <legend>
                      Teleporte global · exige nível {racialTeleportConfig.requiredLevel}
                    </legend>
                    <p className="muted">
                      Compre máscaras na Loja de Fragmentos e marque destinos. Uma expedição de
                      combate para um destino marcado consome a máscara e deixa essa região
                      indisponível para novo teleporte por dois dias.
                    </p>
                    <p className="muted">
                      Máscaras no inventário: {racialTeleportMaskItemCount} · destinos marcados:{' '}
                      {racialTeleportMasks.length}
                    </p>
                    <div className="racial-trait-group">
                      {racialAnchorRegions.map((region) => {
                        const maskActive = racialTeleportMasks.includes(region.id);
                        const cooldownUntil = getRacialTeleportMaskCooldownUntil(
                          character,
                          activeRace,
                          region.id,
                        );
                        const coolingDown = cooldownUntil !== undefined && cooldownUntil > clock();
                        return (
                          <div className="racial-trait-group" key={region.id}>
                            <strong>{region.name}</strong>
                            {maskActive ? (
                              <p className="muted">
                                Destino marcado; máscara será consumida no combate.
                              </p>
                            ) : coolingDown ? (
                              <p className="muted">
                                Destino indisponível até{' '}
                                {new Date(cooldownUntil).toLocaleString('pt-BR', {
                                  timeZone: 'UTC',
                                })}{' '}
                                UTC.
                              </p>
                            ) : (
                              <button
                                className="category-chip"
                                type="button"
                                disabled={
                                  character.level < racialTeleportConfig.requiredLevel ||
                                  racialTeleportMaskItemCount < 1
                                }
                                onClick={() =>
                                  void runSafely(() =>
                                    updateCharacterAction((current) =>
                                      markRacialTeleportDestination(
                                        current,
                                        activeRace,
                                        region.id,
                                        new Set(activeContent.regions.keys()),
                                        clock(),
                                      ),
                                    ),
                                  )
                                }
                              >
                                Marcar destino: {region.name}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </fieldset>
                )}
                {!!activeTraversalCapabilities.length && (
                  <div className="racial-trait-group">
                    <h3>Mobilidade e travessia</h3>
                    <p>
                      {activeTraversalCapabilities.map(getTraversalCapabilityLabel).join(' · ')}
                    </p>
                  </div>
                )}
                {activeRace?.advantages?.length ? (
                  <div className="racial-trait-group">
                    <h3>Vantagens</h3>
                    <ul>
                      {activeRace.advantages.map((trait) => (
                        <li key={trait}>{trait}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {activeRace?.disadvantages?.length ? (
                  <div className="racial-trait-group">
                    <h3>Desvantagens e vulnerabilidades</h3>
                    <ul>
                      {activeRace.disadvantages.map((trait) => (
                        <li key={trait}>{trait}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {!!activeRace?.activityBonuses?.length && (
                  <div className="racial-trait-group">
                    <h3>Bônus de atividades</h3>
                    <ul>
                      {activeRace.activityBonuses.map((bonus) => {
                        const skillName =
                          activeContent.skills.get(bonus.skillId)?.name ?? bonus.skillId;
                        const yieldChange = Math.round((bonus.yieldMultiplier - 1) * 100);
                        const experienceMultiplier = bonus.skillExperienceMultiplier;
                        const experienceChange =
                          experienceMultiplier === undefined
                            ? undefined
                            : Math.round((experienceMultiplier - 1) * 100);
                        return (
                          <li key={bonus.skillId}>
                            <strong>{skillName}:</strong> produção ×{bonus.yieldMultiplier} (
                            {yieldChange > 0 ? '+' : ''}
                            {yieldChange}%){' '}
                            {experienceMultiplier !== undefined &&
                              `· XP de skill ×${experienceMultiplier} (${experienceChange! > 0 ? '+' : ''}${experienceChange}%)`}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {!!racialStatusImmunityLabels.length && (
                  <div className="racial-trait-group">
                    <h3>Imunidades de status</h3>
                    <p>{racialStatusImmunityLabels.join(' · ')}</p>
                  </div>
                )}
                {activeRace?.racialMechanics?.combatShutdown && (
                  <RacialCombatShutdownPanel
                    character={character}
                    race={activeRace}
                    nowMs={clock()}
                  />
                )}
                {!!activeRace?.racialMechanics?.moralConsequences && (
                  <div className="racial-trait-group">
                    <h3>Consequências morais</h3>
                    <ul>
                      {Object.entries(activeRace.racialMechanics.moralConsequences).flatMap(
                        ([alignment, effects]) =>
                          (effects ?? []).map((effect) => (
                            <li key={`${alignment}:${effect.id}`}>
                              <strong>
                                {alignment === 'evil'
                                  ? 'Ações malignas'
                                  : alignment === 'good'
                                    ? 'Ações benignas'
                                    : 'Ações neutras'}
                                :
                              </strong>{' '}
                              {activeContent.effects.get(effect.id)?.name ?? effect.id} · Potência{' '}
                              {combatStatusPotency(effect.potency)} ·{' '}
                              {combatStatusDuration(
                                effect.counter ?? 1,
                                activeContent.effects.get(effect.id),
                              )}
                            </li>
                          )),
                      )}
                    </ul>
                  </div>
                )}
                {!!pendingCombatStartEffects.length && (
                  <div className="racial-trait-group">
                    <h3>Consequências pendentes</h3>
                    <ul>
                      {pendingCombatStartEffects.map((effect, index) => (
                        <li key={`${effect.source?.id ?? 'system'}:${effect.id}:${index}`}>
                          {activeContent.effects.get(effect.id)?.name ?? effect.id} · Potência{' '}
                          {combatStatusPotency(effect.potency)} ·{' '}
                          {combatStatusDuration(
                            effect.counter ?? 1,
                            activeContent.effects.get(effect.id),
                          )}
                          ; aplica no próximo combate.
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!persistentCombatEffects.length && (
                  <div className="racial-trait-group">
                    <h3>Efeitos de combate ativos</h3>
                    <ul>
                      {persistentCombatEffects.map((effect) => {
                        const definition = activeContent.effects.get(effect.id);
                        const sourceLabels = Object.keys(effect.sourcePotencies ?? {}).map(
                          (sourceId) =>
                            sourceId === `player:${character.id}`
                              ? character.name
                              : (activeContent.enemies.get(sourceId)?.name ?? sourceId),
                        );
                        return (
                          <li key={effect.id}>
                            <strong>{definition?.name ?? effect.id}</strong>: Potência{' '}
                            {effect.potency ?? 1} ·{' '}
                            {effect.expiresAtWorldTime === undefined
                              ? 'permanente'
                              : `até ${new Date(effect.expiresAtWorldTime).toISOString()} UTC`}
                            {sourceLabels.length > 0 && ` · Fontes: ${sourceLabels.join(', ')}`}
                            {definition?.description && ` — ${definition.description}`}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {!!racialTagDetails.length && (
                  <div className="racial-trait-group">
                    <h3>Interações no combate</h3>
                    <ul>
                      {racialTagDetails.map((tag) => (
                        <li key={tag.id}>
                          <strong>{tag.name}:</strong> {tag.description}
                        </li>
                      ))}
                      {activeRace?.combatTag && (
                        <li>
                          <strong>{activeRace.combatTag.name}:</strong>{' '}
                          {activeRace.combatTag.description}
                        </li>
                      )}
                    </ul>
                  </div>
                )}
                {!!(racialAttributeChoices.length || racialPermanentEffectMilestones.length) &&
                  activeRace && (
                    <div className="racial-trait-group">
                      <h3>Progressão racial por nível</h3>
                      <p className="muted">
                        Marcos disponíveis e futuros. Os benefícios são aplicados automaticamente
                        quando desbloqueados e ficam salvos no personagem.
                      </p>
                      {racialAttributeChoices.map((choice) => (
                        <fieldset
                          className="energy-choice-group racial-form-picker"
                          key={`${choice.progressionId}:${choice.index}`}
                          aria-label={`Marco racial nível ${choice.requiredLevel}`}
                        >
                          <legend>
                            Nível {choice.requiredLevel}
                            {choice.selectedAttribute
                              ? ` · ${localizedStatLabel(choice.selectedAttribute)}`
                              : ''}
                          </legend>
                          <p className="muted">
                            {choice.unlocked
                              ? `Selecione o atributo que recebe +${choice.multiplierPerChoice * 100}% por este marco.`
                              : `Desbloqueia no nível ${choice.requiredLevel}. Benefício: +${choice.multiplierPerChoice * 100}% em um atributo físico.`}
                          </p>
                          <div className="category-rail">
                            {choice.attributes.map((attribute) => (
                              <button
                                className="category-chip"
                                type="button"
                                key={attribute}
                                aria-pressed={choice.selectedAttribute === attribute}
                                disabled={!choice.unlocked}
                                onClick={() =>
                                  void updateCharacterAction((current) =>
                                    selectRacialAttribute(
                                      current,
                                      activeRace,
                                      choice.progressionId,
                                      choice.index,
                                      attribute,
                                    ),
                                  )
                                }
                              >
                                {localizedStatLabel(attribute)}
                              </button>
                            ))}
                          </div>
                        </fieldset>
                      ))}
                      {racialPermanentEffectMilestones.map((choice) => (
                        <fieldset
                          className="energy-choice-group racial-form-picker"
                          key={`${choice.progressionId}:${choice.index}`}
                          aria-label={`Benefício racial nível ${choice.requiredLevel}`}
                        >
                          <legend>
                            Nível {choice.requiredLevel} ·{' '}
                            {activeContent.effects.get(choice.effectId)?.name ?? choice.effectId}
                          </legend>
                          <p className="muted">
                            {choice.unlocked
                              ? `Ativo: Potência ${choice.potency} permanente.`
                              : `Desbloqueia no nível ${choice.requiredLevel}: Potência ${choice.potency} permanente.`}
                          </p>
                        </fieldset>
                      ))}
                    </div>
                  )}
                {!!activeRace?.racialMechanics?.forbiddenEquipmentProperties.length && (
                  <p className="muted">
                    Equipamentos incompatíveis:{' '}
                    {activeRace.racialMechanics.forbiddenEquipmentProperties.join(', ')}.
                  </p>
                )}
                {!!activeRace?.racialMechanics?.summonSizeControls.length && (
                  <div className="racial-trait-group">
                    <h3>Entidades invocadas</h3>
                    {activeRace.racialMechanics.summonSizeControls.map((control) => {
                      const action = activeRace.combatActions?.find(
                        ({ id }) => id === control.actionId,
                      );
                      const requiredLevel =
                        action?.requiredLevel === undefined
                          ? undefined
                          : Math.floor(action.requiredLevel * racialRequirementMultiplier);
                      const unlocked =
                        requiredLevel === undefined || character.level >= requiredLevel;
                      return (
                        <fieldset
                          className="energy-choice-group racial-form-picker"
                          key={control.id}
                        >
                          <legend>{control.label}</legend>
                          <p className="muted">
                            A esfera acompanha o combate e ataca automaticamente com o elemento
                            escolhido. Tamanho configurável em metros; requer valor maior que zero.
                            {!unlocked && action?.requiredLevel !== undefined
                              ? ` Desbloqueia no nível ${requiredLevel}.`
                              : ''}
                          </p>
                          <label className="energy-stat-row">
                            <span>Altura (m)</span>
                            <input
                              aria-label={control.label}
                              type="number"
                              step="any"
                              value={getRacialSummonSize(character, activeRace, control.id)}
                              disabled={!unlocked}
                              onChange={(event) => {
                                const value = event.currentTarget.valueAsNumber;
                                if (!Number.isFinite(value) || value <= 0) return;
                                void runSafely(() =>
                                  updateCharacterAction((current) =>
                                    setRacialSummonSize(current, activeRace, control.id, value),
                                  ),
                                );
                              }}
                            />
                          </label>
                        </fieldset>
                      );
                    })}
                  </div>
                )}
                {activeRace &&
                  (activeRace.racialMechanics?.heightScaling ||
                    activeRace.racialMechanics?.heightProfile) && (
                    <RacialHeightPanel
                      key={`${activeRace.id}:${String(getRacialHeight(character, activeRace))}`}
                      character={character}
                      race={activeRace}
                      onSave={(heightMeters) =>
                        void runSafely(() =>
                          updateCharacterAction((current) =>
                            setRacialHeight(current, activeRace, heightMeters),
                          ),
                        )
                      }
                    />
                  )}
                {activeRace && racialTransitionProgress.length > 0 && (
                  <div className="racial-trait-group">
                    <h3>Transformações raciais</h3>
                    {racialTransitionProgress.map((progress) => {
                      const transition = activeRace.racialMechanics!.transitions.find(
                        ({ id }) => id === progress.transitionId,
                      )!;
                      return (
                        <article className="authored-action-summary" key={transition.id}>
                          <h4>{transition.name}</h4>
                          <p>{transition.description}</p>
                          {progress.selected ? (
                            <p className="muted">Concluída e salva no personagem.</p>
                          ) : !progress.unlocked ? (
                            <p className="muted">
                              Desbloqueia no nível {progress.requiredLevel} (após o nível{' '}
                              {progress.requiredLevel - 1}).
                            </p>
                          ) : progress.missingItems.length > 0 ? (
                            <p className="muted">
                              Requer:{' '}
                              {progress.missingItems
                                .map(({ itemId, required, owned }) => {
                                  const itemName = activeContent.items.get(itemId)?.name ?? itemId;
                                  return `${itemName} ${owned}/${required}`;
                                })
                                .join(' · ')}
                              .
                            </p>
                          ) : (
                            <button
                              className="primary-button"
                              type="button"
                              onClick={() =>
                                void runSafely(() =>
                                  updateCharacterAction((current) =>
                                    applyRacialTransition(current, activeRace, transition.id),
                                  ),
                                )
                              }
                            >
                              Realizar transformação
                            </button>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
                {activeRace?.racialMechanics?.consciousnessShutdown && (
                  <div className="racial-trait-group">
                    <h3>Consciência artificial</h3>
                    {racialConsciousnessShutdown ? (
                      <>
                        <p>
                          Consciência desligada. O criador original pode restaurá-la ao concluir{' '}
                          {activeContent.activities.get(
                            racialConsciousnessShutdown.recoveryActivityId,
                          )?.name ?? racialConsciousnessShutdown.recoveryActivityId}{' '}
                          por pelo menos{' '}
                          {racialConsciousnessShutdown.recoveryDurationMs / 3_600_000} horas.
                        </p>
                        <button
                          className="primary-button"
                          type="button"
                          onClick={() => setTab('activities')}
                        >
                          Solicitar restauração
                        </button>
                      </>
                    ) : (
                      <p>
                        Ao chegar a 0 HP, a consciência desliga e somente o criador original pode
                        restaurá-la.
                      </p>
                    )}
                  </div>
                )}
                {!!activeRace?.racialMechanics?.features.length && (
                  <div className="racial-trait-group">
                    <h3>Características mecânicas</h3>
                    <ul>
                      {activeRace.racialMechanics.features.map((feature) => (
                        <li key={feature.id}>
                          <strong>
                            {feature.name}
                            {deactivatedRacialFeatureIds.has(feature.id) ? ' · inativa' : ''}:
                          </strong>{' '}
                          {feature.description}
                          {getRacialFeatureDeactivation(character, activeRace, feature.id) && (
                            <span className="muted">
                              {' '}
                              Desativada por{' '}
                              {
                                getRacialFeatureDeactivation(character, activeRace, feature.id)!
                                  .name
                              }
                              .
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!authoredRacialActions.length && (
                  <div className="racial-trait-group">
                    <h3>Habilidades autorais</h3>
                    {authoredRacialActions.map((action) => {
                      const fields = action.authoring!.fields;
                      const authoredName = getAuthoredCombatActionFieldValue(
                        character,
                        action,
                        'name',
                      );
                      const authoredDescription = getAuthoredCombatActionFieldValue(
                        character,
                        action,
                        'description',
                      );
                      return (
                        <article className="authored-action-summary" key={action.id}>
                          <h4>{String(authoredName ?? action.name)}</h4>
                          {typeof authoredDescription === 'string' && <p>{authoredDescription}</p>}
                          <dl>
                            {fields
                              .filter(
                                ({ property }) => property !== 'name' && property !== 'description',
                              )
                              .map((field) => {
                                const value = getAuthoredCombatActionFieldValue(
                                  character,
                                  action,
                                  field.property,
                                );
                                const optionLabel = field.options?.find(
                                  (option) => option.value === String(value),
                                )?.label;
                                return (
                                  <div key={field.property}>
                                    <dt>{field.label}</dt>
                                    <dd>{optionLabel ?? String(value ?? '')}</dd>
                                  </div>
                                );
                              })}
                          </dl>
                        </article>
                      );
                    })}
                  </div>
                )}
                {hasRacialLanguageCapabilities(racialLanguageCapabilities) && (
                  <div className="racial-trait-group">
                    <h3>Idiomas raciais</h3>
                    {racialLanguageCapabilities.understandsAll ? (
                      <p>
                        Compreende todas as línguas
                        {excludedUnderstandingLanguages.length > 0 &&
                          ` exceto ${excludedUnderstandingLanguages.join(' e ')}`}
                        .
                      </p>
                    ) : (
                      <p>
                        Compreende:{' '}
                        {explicitlyUnderstoodLanguages.map(racialLanguageName).join(', ') ||
                          'nenhum idioma racial listado'}
                        .
                      </p>
                    )}
                    {racialLanguageCapabilities.speaksAll ? (
                      <p>
                        Fala todos os idiomas
                        {excludedSpokenLanguages.length > 0 &&
                          ` exceto ${excludedSpokenLanguages.join(' e ')}`}
                        .
                      </p>
                    ) : (
                      !!explicitlySpokenLanguages.length && (
                        <p>Fala: {explicitlySpokenLanguages.map(racialLanguageName).join(', ')}.</p>
                      )
                    )}
                    {racialLanguageCapabilities.additionalLanguage && (
                      <div>
                        {character.level <
                        racialLanguageCapabilities.additionalLanguage.requiredLevel ? (
                          <p>
                            Pode aprender um idioma adicional no nível{' '}
                            {racialLanguageCapabilities.additionalLanguage.requiredLevel}.
                          </p>
                        ) : learnedAdditionalLanguageId ? (
                          <p>
                            Idioma adicional aprendido:{' '}
                            {racialLanguageName(learnedAdditionalLanguageId)}.
                          </p>
                        ) : (
                          <GameSelect
                            id={`${character.id}-${activeRace!.id}-additional-language`}
                            label="Aprender idioma adicional"
                            value=""
                            options={[
                              { value: '', label: 'Selecione um idioma' },
                              ...learnableAdditionalLanguages.map(({ id, name }) => ({
                                value: id,
                                label: name,
                              })),
                            ]}
                            onChange={(languageId) => {
                              const nextCharacter = learnAdditionalRacialLanguage(
                                character,
                                activeRace,
                                languageId,
                                activeContent.languages.values(),
                              );
                              if (nextCharacter) {
                                void runSafely(() => updateCharacterAction(() => nextCharacter));
                              }
                            }}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
                {activeRace && (
                  <RacialTrueNamePanel
                    key={`${character.id}:${activeRace.id}`}
                    character={character}
                    race={activeRace}
                    onSave={(nextCharacter) =>
                      void runSafely(() => updateCharacterAction(() => nextCharacter))
                    }
                  />
                )}
                {activeRace?.racialMechanics?.sacrificialWishes && activeRace && (
                  <SacrificialWishPanel
                    character={character}
                    race={activeRace}
                    content={activeContent}
                    onGrant={(wish) => {
                      void runSafely(() =>
                        updateCharacterAction((current) =>
                          grantSacrificialWish(current, activeRace, activeContent, wish, clock()),
                        ),
                      );
                    }}
                  />
                )}
                {activeRace?.id === 'feral' && activeRace && (
                  <FeralProfilePanel
                    character={character}
                    onSave={(profile) =>
                      void runSafely(() =>
                        updateCharacterAction((current) =>
                          createFeralProfile(current, activeRace, profile),
                        ),
                      )
                    }
                  />
                )}
                {activeRace?.racialMechanics?.organicDigestion && (
                  <div className="racial-trait-group">
                    <h3>Digestão orgânica</h3>
                    <p>
                      Pode digerir itens com a propriedade{' '}
                      {activeRace.racialMechanics.organicDigestion.itemProperty}; cada unidade
                      restaura até {activeRace.racialMechanics.organicDigestion.hpPerItem} HP. Não
                      há necessidade de comida ou sono.
                    </p>
                  </div>
                )}
                {racialRestNeed && activeRace && (
                  <div className="racial-trait-group">
                    <h3>Repouso e desgaste</h3>
                    {racialRestState ? (
                      <p>
                        {racialRestState.combatsSinceRest} combates acumulados desde o último
                        repouso.{' '}
                        {racialRestStatusEffects.length > 0 && racialRestState.combatsSinceRest > 0
                          ? `Desgaste acumulado para o próximo combate: ${racialRestStatusEffects
                              .map(
                                (effect) =>
                                  `${activeContent.effects.get(effect.id)?.name ?? effect.id} ${effect.potency}/${effect.counter}`,
                              )
                              .join(', ')}.`
                          : racialRestGracePassed
                            ? 'O próximo combate acrescenta o primeiro estágio de desgaste.'
                            : `O desgaste começa após ${Math.ceil(racialRestNeed.graceDurationMs / 86_400_000)} dias sem repouso.`}
                      </p>
                    ) : (
                      <p>O acompanhamento do desgaste começará na próxima atualização do jogo.</p>
                    )}
                    <p>
                      {activeContent.activities.get(racialRestNeed.activityId)?.name ??
                        racialRestNeed.activityId}{' '}
                      restaura o Boneco após{' '}
                      {Math.ceil(racialRestNeed.recoveryDurationMs / 3_600_000)} horas de descanso.
                      A atividade fica disponível na categoria Descanso.
                    </p>
                  </div>
                )}
                {!!activeRace?.racialMechanics?.needs.length && (
                  <div className="racial-trait-group">
                    <h3>Necessidades fisiológicas</h3>
                    {activeRace.racialMechanics.needs.map((need) => {
                      const missedIntervals = getRacialNeedMissedIntervals(character, need.id);
                      const suppressedCount = need.powerIds.filter((powerId) =>
                        racialNeedPenalties.suppressedPowerIds.includes(powerId),
                      ).length;
                      const intervalDays = need.intervalMs / 86_400_000;
                      const intervalLabel = `${intervalDays} ${intervalDays === 1 ? 'dia' : 'dias'}`;
                      const needStatus = need.penaltyEffect
                        ? racialNeedStatusEffects.find(({ id }) => id === need.penaltyEffect?.id)
                        : undefined;
                      const penaltyName = need.penaltyEffect
                        ? (activeContent.effects.get(need.penaltyEffect.id)?.name ??
                          need.penaltyEffect.id)
                        : undefined;
                      const penaltyThreshold = need.graceIntervals + 1;
                      return (
                        <p key={need.id}>
                          <strong>
                            {activeContent.items.get(need.itemId)?.name ?? need.itemId}:
                          </strong>{' '}
                          {missedIntervals} {missedIntervals === 1 ? 'período' : 'períodos'} de{' '}
                          {intervalLabel} sem alimento
                          {need.powerIds.length > 0 && (
                            <>
                              ; {suppressedCount}/{need.powerIds.length} poderes suprimidos;
                              atributos físicos ×
                              {racialNeedPenalties.attributeMultiplier.toFixed(2)}
                            </>
                          )}
                          {needStatus
                            ? `; penalidade ativa: ${penaltyName}, Potência ${needStatus.potency ?? 1}`
                            : need.penaltyEffect
                              ? `; após ${penaltyThreshold} ${penaltyThreshold === 1 ? 'período' : 'períodos'}, aplica ${penaltyName} Potência ${need.penaltyEffect.potency ?? 1}`
                              : ''}
                          . Consuma este item no inventário para satisfazer a necessidade.
                        </p>
                      );
                    })}
                  </div>
                )}
                {activeRace &&
                  !!(
                    activeRace.racialMechanics?.talentSlots.length ||
                    activeRace.racialMechanics?.prodigyTalentSlot
                  ) && (
                    <RacialTalentPanel
                      character={character}
                      race={activeRace}
                      content={activeContent}
                      onCreate={(talent) =>
                        void runSafely(() =>
                          updateCharacterAction((current) =>
                            createRacialTalent(current, activeRace, activeContent, talent),
                          ),
                        )
                      }
                    />
                  )}
                {!!activeRace?.combatActions?.length && (
                  <div className="racial-trait-group">
                    <h3>Técnicas raciais automáticas</h3>
                    <p className="muted">
                      A ordem define a prioridade quando as condições coincidem.
                    </p>
                    <ol
                      aria-label="Prioridade das técnicas raciais"
                      className="racial-action-priority-list"
                    >
                      {racialActionPriority.map((actionId, index) => {
                        const action = activeRacialActions.find(({ id }) => id === actionId)!;
                        const statusRequirement = action.properties?.find(
                          (property) =>
                            property.startsWith('requires-charge') ||
                            property.startsWith('requires-fury') ||
                            property.startsWith('requires-blessing'),
                        );
                        const requirementAmount =
                          /-(\d+)$/.exec(statusRequirement ?? '')?.[1] ?? '1';
                        const requirementResource = statusRequirement?.startsWith('requires-fury')
                          ? 'Fúria'
                          : statusRequirement?.startsWith('requires-blessing')
                            ? 'Bençãos'
                            : 'Cargas';
                        return (
                          <li key={action.id}>
                            <div>
                              <strong>{action.name}:</strong>{' '}
                              {action.description ? `${action.description} ` : ''}
                              {statusRequirement
                                ? `exige ${requirementAmount} ${requirementResource}; `
                                : ''}
                              {action.requiredLevel &&
                              character.level <
                                Math.floor(action.requiredLevel * racialRequirementMultiplier)
                                ? `desbloqueia no nível ${Math.floor(
                                    action.requiredLevel * racialRequirementMultiplier,
                                  )}`
                                : 'disponível no combate automático'}
                            </div>
                            <div className="racial-action-priority-controls">
                              <span>Prioridade {index + 1}</span>
                              <button
                                aria-label={`Mover ${action.name} para cima`}
                                disabled={index === 0}
                                onClick={() =>
                                  void updateCharacterAction((current) =>
                                    moveRacialCombatActionPriority(
                                      current,
                                      activeRace,
                                      action.id,
                                      -1,
                                    ),
                                  )
                                }
                                type="button"
                              >
                                ↑
                              </button>
                              <button
                                aria-label={`Mover ${action.name} para baixo`}
                                disabled={index === racialActionPriority.length - 1}
                                onClick={() =>
                                  void updateCharacterAction((current) =>
                                    moveRacialCombatActionPriority(
                                      current,
                                      activeRace,
                                      action.id,
                                      1,
                                    ),
                                  )
                                }
                                type="button"
                              >
                                ↓
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                )}
                {activeRace?.id === 'vampire' && (
                  <div className="racial-trait-group">
                    <h3>Aliados — Vampiros subvertidos</h3>
                    {controlledVampires.length ? (
                      <ul>
                        {controlledVampires.map((ally) => (
                          <li key={ally.id}>
                            <strong>{ally.name}</strong>
                            {ally.level === undefined ? '' : ` · nível ${ally.level}`}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">Nenhum Vampiro subvertido acompanha este personagem.</p>
                    )}
                    <p className="muted">
                      Aliados vinculados entram automaticamente nas próximas expedições e combatem
                      os inimigos do criador.
                    </p>
                  </div>
                )}
                {!!activeRace?.racialMechanics?.forms.length && (
                  <fieldset className="energy-choice-group racial-form-picker">
                    <legend>Transformações raciais</legend>
                    <p className="muted">
                      A forma selecionada afeta automaticamente os combates desta raça.
                      {selectedRacialForm
                        ? ` Ativa: ${selectedRacialForm.name}.`
                        : ' Nenhuma forma selecionada.'}
                    </p>
                    <div className="category-rail">
                      {activeRace.racialMechanics.forms.map((form) => {
                        const unlocked = character.level >= form.requiredLevel;
                        const suppressed = racialNeedPenalties.suppressedPowerIds.includes(
                          `racial-form:${form.id}`,
                        );
                        return (
                          <button
                            className="category-chip"
                            type="button"
                            key={form.id}
                            aria-pressed={activeRacialFormId === form.id}
                            disabled={!unlocked || suppressed}
                            onClick={() =>
                              void runSafely(() =>
                                updateCharacterAction((current) =>
                                  selectRacialForm(
                                    current,
                                    activeRace,
                                    (current.racialForm ??
                                      activeRace.racialMechanics?.defaultFormId) === form.id
                                      ? undefined
                                      : form.id,
                                  ),
                                ),
                              )
                            }
                          >
                            {form.name}
                            {suppressed
                              ? ' · suprimida pela necessidade racial'
                              : unlocked
                                ? ''
                                : ` · nível ${form.requiredLevel}`}
                          </button>
                        );
                      })}
                    </div>
                    {selectedRacialForm && (
                      <>
                        <p>{selectedRacialForm.description}</p>
                        {activeRace?.id === 'slime' &&
                          selectedRacialForm.id === 'witnessed-face' && (
                            <label>
                              Pessoa cuja aparência foi vista
                              <input
                                autoComplete="off"
                                maxLength={120}
                                value={racialAppearance}
                                onChange={(event) => {
                                  const appearance = event.currentTarget.value;
                                  void runSafely(() =>
                                    updateCharacterAction((current) => ({
                                      ...current,
                                      extensions: {
                                        ...current.extensions,
                                        racialAppearance: appearance,
                                      },
                                    })),
                                  );
                                }}
                              />
                            </label>
                          )}
                        {activeRace?.id === 'slime' &&
                          selectedRacialForm.id === 'witnessed-face' &&
                          racialAppearance.trim() && (
                            <p className="muted">Aparência ativa: {racialAppearance.trim()}.</p>
                          )}
                        {!!selectedRacialForm.effects.length && (
                          <p className="muted">
                            Efeitos ao entrar em combate:{' '}
                            {selectedRacialForm.effects
                              .map(
                                (effect) => activeContent.effects.get(effect.id)?.name ?? effect.id,
                              )
                              .join(' · ')}
                            .
                          </p>
                        )}
                      </>
                    )}
                  </fieldset>
                )}
                {racialCombatPreferences.map((preference) => {
                  const options = racialPreferenceOptions.get(preference.id)!;
                  const selected =
                    character.racialPreferences?.[preference.id] ?? preference.defaultValue;
                  const updatePreference = (current: Character, value: string | undefined) =>
                    preference.optionsSource === 'enemy-registry'
                      ? selectRacialPreferenceFromRegistry(
                          current,
                          activeRace!,
                          preference.id,
                          value,
                          activeContent.enemies.values(),
                        )
                      : selectRacialPreference(
                          current,
                          activeRace!,
                          preference.id,
                          value,
                          options.map(({ id }) => id),
                        );
                  return (
                    <fieldset
                      className="energy-choice-group racial-form-picker"
                      key={preference.id}
                    >
                      <legend>{preference.name}</legend>
                      <p className="muted">{preference.description}</p>
                      {preference.lockedAfterSet &&
                        character.racialPreferences?.[preference.id] !== undefined && (
                          <p className="muted">Esta escolha fica fixa após ser salva.</p>
                        )}
                      <div className="category-rail">
                        {!preference.options && (
                          <button
                            className="category-chip"
                            type="button"
                            aria-pressed={selected === undefined}
                            onClick={() =>
                              void updateCharacterAction((current) =>
                                updatePreference(current, undefined),
                              )
                            }
                          >
                            Nenhuma
                          </button>
                        )}
                        {options.map((option) => (
                          <button
                            className="category-chip"
                            type="button"
                            key={option.id}
                            disabled={
                              preference.lockedAfterSet === true &&
                              character.racialPreferences?.[preference.id] !== undefined &&
                              character.racialPreferences[preference.id] !== option.id
                            }
                            aria-pressed={selected === option.id}
                            onClick={() =>
                              void updateCharacterAction((current) =>
                                updatePreference(
                                  current,
                                  current.racialPreferences?.[preference.id] === option.id &&
                                    !preference.lockedAfterSet
                                    ? undefined
                                    : option.id,
                                ),
                              )
                            }
                          >
                            {option.name}
                          </button>
                        ))}
                      </div>
                      <p className="muted">
                        Escolhida: {options.find(({ id }) => id === selected)?.name ?? 'nenhuma'}.
                      </p>
                    </fieldset>
                  );
                })}
                {!!racialElementChoices.length && (
                  <fieldset className="energy-choice-group racial-form-picker">
                    <legend>Elemento racial</legend>
                    <p className="muted">
                      {racialElementInstruction}
                      {racialElementChoiceRequiredLevel
                        ? ` Desbloqueia no nível ${racialElementChoiceRequiredLevel}.`
                        : ''}
                    </p>
                    <div className="category-rail">
                      {displayedRacialElementChoices.map((choice) => (
                        <button
                          className="category-chip"
                          type="button"
                          key={choice.id}
                          aria-pressed={character.racialElement === choice.id}
                          disabled={
                            (racialElementChoiceRequiredLevel !== undefined &&
                              character.level < racialElementChoiceRequiredLevel) ||
                            racialElementLocked
                          }
                          onClick={() =>
                            void updateCharacterAction((current) =>
                              selectRacialElement(
                                current,
                                activeRace!,
                                current.racialElement === choice.id ? undefined : choice.id,
                                racialElementChoiceRequiredLevel,
                              ),
                            )
                          }
                        >
                          {choice.name}
                        </button>
                      ))}
                    </div>
                    {racialElementUsesPathAffinity &&
                      displayedRacialElementChoices.length === 0 && (
                        <p className="muted" role="status">
                          Selecione uma afinidade na progressão energética para liberar esta
                          escolha.
                        </p>
                      )}
                    {character.racialElement && (
                      <p className="muted">
                        {
                          racialElementChoices.find(
                            (choice) => choice.id === character.racialElement,
                          )?.description
                        }
                      </p>
                    )}
                  </fieldset>
                )}
                {racialDerivedTechniques.map((technique) => {
                  const nodes =
                    (character.racialElement
                      ? technique.nodeUnlocksByElement[character.racialElement]
                      : undefined) ?? [];
                  const selectedElement = racialElementChoices.find(
                    ({ id }) => id === character.racialElement,
                  );
                  return (
                    <div className="racial-trait-group" key={technique.id}>
                      <h3>{technique.name}</h3>
                      <p>{technique.description}</p>
                      <p className="muted">
                        Origem: {technique.sourceActionName}.
                        {selectedElement ? ` Elemento ativo: ${selectedElement.name}.` : ''}
                      </p>
                      <button
                        className="primary-button"
                        type="button"
                        disabled={nodes.length === 0}
                        onClick={() =>
                          void runSafely(async () => {
                            await updateCharacterAction((current) => unlockNodes(current, nodes));
                            setCharacterView('nodes');
                          })
                        }
                      >
                        Criar técnica derivada
                      </button>
                    </div>
                  );
                })}
              </section>
              <section className="panel">
                <p className="eyebrow">{t('character.class')}</p>
                <h2>{activeContent.classes.get(character.classId)?.name ?? character.classId}</h2>
                <p>
                  {activeContent.classes.get(character.classId)?.description ??
                    'Classe carregada no save.'}
                </p>
              </section>
              <section className="panel">
                <p className="eyebrow">Prodígios</p>
                {character.prodigy ? (
                  <>
                    <h2>
                      {
                        prodigyArchetypes.find(({ id }) => id === character.prodigy?.archetype)
                          ?.name
                      }
                    </h2>
                    <p>
                      {
                        prodigyArchetypes.find(({ id }) => id === character.prodigy?.archetype)
                          ?.benefit
                      }
                    </p>
                    <p className="muted">
                      Benefícios comuns: 100 pontos ao despertar; duração de treinos ÷
                      {prodigyBenefits.trainingSpeedMultiplier}, +20% de ganho, requisitos numéricos
                      pela metade e percepção de ataques até 2× mais rápidos; isso não concede
                      reação nem esquiva automática.
                    </p>
                  </>
                ) : (
                  <>
                    <h2>Arquétipo não escolhido</h2>
                    <p className="muted">
                      Desbloqueia no nível 20. Escolha uma vez; a escolha concede 100 pontos de
                      atributo.
                    </p>
                    <div className="category-rail">
                      {prodigyArchetypes.map((archetype) => (
                        <button
                          className="category-chip"
                          type="button"
                          key={archetype.id}
                          disabled={character.level < 20}
                          onClick={() =>
                            void runSafely(() =>
                              updateCharacterAction((current) =>
                                claimProdigy(current, archetype.id, activeContent.systems),
                              ),
                            )
                          }
                        >
                          {archetype.name}
                        </button>
                      ))}
                    </div>
                    <small className="muted">
                      Duração do treino ÷{prodigyBenefits.trainingSpeedMultiplier} e requisitos ×
                      {prodigyBenefits.requirementMultiplier} após despertar.
                    </small>
                  </>
                )}
              </section>
              <section className="panel">
                <p className="eyebrow">{t('character.energy')}</p>
                <h2>{localizedStatLabel(character.energy.affinity)}</h2>
                <fieldset className="energy-choice-group">
                  <legend>{t('character.energyPath')}</legend>
                  <p className="muted">{t('character.energyPathPermanent')}</p>
                  <div className="category-rail">
                    {(
                      [
                        { id: 'mana', label: t('energy.mana') },
                        { id: 'aura', label: t('energy.aura') },
                        { id: 'unaffiliated', label: t('energy.none') },
                      ] as const
                    ).map((path) => (
                      <button
                        className="category-chip"
                        type="button"
                        key={path.id}
                        aria-pressed={character.energy.affinity === path.id}
                        disabled={
                          character.energy.affinity !== 'unawakened' &&
                          character.energy.affinity !== path.id
                        }
                        onClick={() =>
                          void updateCharacterAction((current) =>
                            selectEnergyPath(current, path.id as EnergyPath),
                          )
                        }
                      >
                        {path.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                {character.energy.affinity === 'mana' && (
                  <fieldset className="energy-choice-group">
                    <legend>{t('character.manaAffinities')}</legend>
                    <p className="muted">{t('character.manaAffinitiesHelp')}</p>
                    <div className="category-rail">
                      {manaAffinityDefinitions.map((affinity) => {
                        const selected = selectedManaAffinities.includes(affinity.id);
                        return (
                          <button
                            className="category-chip"
                            type="button"
                            key={affinity.id}
                            aria-pressed={selected}
                            disabled={
                              character.extensions.manaAffinitiesLocked === true ||
                              (!selected && selectedManaAffinities.length >= 4)
                            }
                            onClick={() =>
                              void updateCharacterAction((current) => {
                                const currentSelection = current.energy.affinities ?? [];
                                const nextSelection = currentSelection.includes(affinity.id)
                                  ? currentSelection.filter((id) => id !== affinity.id)
                                  : [...currentSelection, affinity.id];
                                return selectManaAffinities(
                                  current,
                                  nextSelection,
                                  manaAffinityDefinitions,
                                  activeRace,
                                );
                              })
                            }
                          >
                            {affinity.name}
                          </button>
                        );
                      })}
                    </div>
                    {character.extensions.manaAffinitiesLocked === true ? (
                      <p className="muted" role="status">
                        {t('character.manaAffinitiesSealed')}
                      </p>
                    ) : (
                      <button
                        className="quiet-button"
                        type="button"
                        disabled={selectedManaAffinities.length === 0}
                        onClick={() =>
                          void updateCharacterAction((current) => sealManaAffinities(current))
                        }
                      >
                        {t('character.sealManaAffinities')}
                      </button>
                    )}
                    <div className="energy-mastery-list" aria-label="Maestria de Mana">
                      {selectedManaAffinities.map((affinityId) => {
                        const mastery = character.energy.mastery?.[`mana:${affinityId}`] ?? 0;
                        return (
                          <p key={affinityId}>
                            {manaAffinityDefinitions.find(({ id }) => id === affinityId)?.name ??
                              affinityId}
                            : {mastery} / 300 de maestria
                          </p>
                        );
                      })}
                    </div>
                  </fieldset>
                )}
                {character.energy.affinity === 'mana' && (
                  <ManaProgression
                    character={character}
                    definition={activeContent.energies.get('energy:mana')}
                    systems={activeContent.systems}
                    unaffiliatedDefinition={activeContent.energies.get('energy:unaffiliated')}
                  />
                )}
                <RacialTechniqueLibrary
                  character={character}
                  race={activeRace}
                  definition={racialTechniqueLibraryEnergy}
                  systems={activeContent.systems}
                  unaffiliatedDefinition={activeContent.energies.get('energy:unaffiliated')}
                  now={clock()}
                  onLearn={(techniqueId) => {
                    void runSafely(() =>
                      updateCharacterAction((current) =>
                        learnRacialTechnique(
                          current,
                          activeRace!,
                          racialTechniqueLibraryEnergy,
                          techniqueId,
                          clock(),
                          activeContent.systems,
                          activeContent.energies.get('energy:unaffiliated'),
                        ),
                      ),
                    );
                  }}
                />
                {character.energy.affinity === 'aura' && (
                  <fieldset className="energy-choice-group">
                    <legend>Cultivo de Aura</legend>
                    <p>
                      Reino: <strong>{auraRealm?.name ?? 'Iniciado'}</strong> · Chi:{' '}
                      {character.attributes.energetic.chi ?? 0}
                    </p>
                    <p className="muted">
                      Força, Resistência e Velocidade +
                      {Math.round((auraBenefits.physicalMultiplier - 1) * 100)}%; dano físico
                      reduzido {Math.round(auraBenefits.physicalDamageReduction * 100)}%; densidade
                      de Aura ×{auraBenefits.auraDensityMultiplier}.
                      {auraBenefits.auraCollectionMultiplier > 1
                        ? ` Coleta de Aura ×${auraBenefits.auraCollectionMultiplier}.`
                        : ''}
                      {auraBenefits.auraSense
                        ? ' Sentido de Aura ativo: detecta todas as energias exceto Nulo e estima a força dos adversários.'
                        : ''}
                      {auraBenefits.materialization ? ' Materialização de Aura ativa.' : ''}
                      {auraBenefits.controlledStrengtheningMultiplier > 1
                        ? ` Fortalecimento controlado ×${auraBenefits.controlledStrengtheningMultiplier} ativo.`
                        : ''}
                      {auraBenefits.superegoEligible
                        ? ' Superego habilitado após três feitos.'
                        : ''}
                      {auraBenefits.sixthSense
                        ? ' Sexto sentido ativo: reage automaticamente a ataques de pontos cegos.'
                        : ''}
                      {auraBenefits.externalChiStoragePerMinute > 0
                        ? ` Armazenamento externo: +${auraBenefits.externalChiStoragePerMinute} Aura/min.`
                        : ''}
                    </p>
                    {auraBenefits.sixthSense && (
                      <div className="energy-concealment-control">
                        <p className="muted">
                          {character.energy.auraDensityConcealed
                            ? `Ocultação ativa: usuários que estimam sua força percebem cerca de ${Math.floor((character.attributes.energetic.chi ?? 0) / Math.max(1, auraBenefits.auraDensityMultiplier)).toLocaleString('pt-BR')} Chi; para eles, você parece um usuário iniciante de Aura. Seu Chi e seus efeitos de combate continuam iguais.`
                            : 'Igual aos Céus permite ocultar a densidade de Aura para parecer um usuário iniciante na percepção energética.'}
                        </p>
                        <button
                          className="quiet-button"
                          type="button"
                          aria-pressed={character.energy.auraDensityConcealed === true}
                          onClick={() =>
                            void runSafely(() =>
                              updateCharacterAction((current) => ({
                                ...current,
                                energy: {
                                  ...current.energy,
                                  auraDensityConcealed: !current.energy.auraDensityConcealed,
                                },
                              })),
                            )
                          }
                        >
                          {character.energy.auraDensityConcealed
                            ? 'Revelar densidade de Aura'
                            : 'Ocultar densidade de Aura'}
                        </button>
                      </div>
                    )}
                    {auraNextRealm ? (
                      <p className="muted">
                        Próximo reino: {auraNextRealm.name} —{' '}
                        {auraNextRealm.minimumChi.toLocaleString('pt-BR')} Chi (
                        {auraChiRemaining === 1 ? 'Falta' : 'Faltam'}{' '}
                        {auraChiRemaining.toLocaleString('pt-BR')} Chi).
                        {auraNextRealmBenefits.length > 0 &&
                          ` Benefícios ao alcançar: ${auraNextRealmBenefits.join(' · ')}.`}
                      </p>
                    ) : (
                      <p className="muted">Todos os reinos de Aura alcançados.</p>
                    )}
                    <AuraEgoComposer
                      key={character.id}
                      character={character}
                      statusDefinitions={[...activeContent.effects.values()]}
                      onSave={(input: AuraEgoManifestationInput) =>
                        void runSafely(() =>
                          updateCharacterAction((current) =>
                            saveAuraEgoManifestation(current, input),
                          ),
                        )
                      }
                    />
                    <p className="muted">
                      Feitos para Superego: Iluminado vencido{' '}
                      {auraFeats.illuminatedVictory ? '✓' : '—'} · duelos de Ego{' '}
                      {auraFeats.egoDuels ?? 0}/21 · usuário de Mana mais forte vencido{' '}
                      {auraFeats.strongerManaVictory ? '✓' : '—'}.
                    </p>
                    {character.energy.auraSuperego ? (
                      <p role="status">Superego desperto: técnicas avançadas de Ego liberadas.</p>
                    ) : (
                      <button
                        className="quiet-button"
                        type="button"
                        disabled={!canUnlockSuperego}
                        onClick={() =>
                          void runSafely(() =>
                            updateCharacterAction((current) => unlockAuraSuperego(current)),
                          )
                        }
                      >
                        Despertar Superego (50.000 Chi e três feitos)
                      </button>
                    )}
                  </fieldset>
                )}
                {character.energy.affinity === 'unaffiliated' && (
                  <fieldset className="energy-choice-group">
                    <legend>Sem Afinidade</legend>
                    <p className="muted" role="status">
                      {character.energy.unaffiliatedStage === 'celestial-restriction'
                        ? 'Restrição Celestial ativa: +150 atributos físicos, 40% de redução de dano, efeitos energéticos diretos a 20%, imunidade a ilusão/subordinação/intimidação/sedução, visão de usuários de Mana/Aura e alvos etéreos, Prenúncio Celestial (evita um ataque surpresa por combate), Sede Assassina (+10% do maior atributo físico de cada inimigo eliminado), Aptidão Intuitiva (metade dos requisitos numéricos), Escolhidos pela Morte (ação e movimento em distorções de tempo/espaço/gravidade), invisibilidade sem presença, travessia de barreiras mágicas, salto aéreo e caminhada em paredes para rotas verticais de Caelum. Mana e Aura não podem ser usadas em ações mágicas, salvo por armas físicas, mecânicas ou passivas.'
                        : 'Forma Incompleta: +40 em cada atributo físico, 20% menos dano recebido, treinamento físico acelerado, metade dos requisitos numéricos de habilidades e técnicas, percepção de energia e alvos etéreos sem revelá-los visualmente, invisibilidade sem presença e travessia de barreiras mágicas. Mana e Aura não podem ser usadas em ações mágicas, salvo por armas físicas, mecânicas ou passivas.'}
                    </p>
                    {character.energy.unaffiliatedStage !== 'celestial-restriction' && (
                      <>
                        <p className="muted">Restrição Celestial: desbloqueio por nível 100.</p>
                        <button
                          className="quiet-button"
                          type="button"
                          disabled={character.level < 100}
                          onClick={() =>
                            void runSafely(() =>
                              updateCharacterAction((current) =>
                                unlockCelestialRestriction(
                                  current,
                                  activeContent.energies.get('energy:unaffiliated')!,
                                ),
                              ),
                            )
                          }
                        >
                          Despertar Restrição Celestial
                        </button>
                      </>
                    )}
                  </fieldset>
                )}
                {activeEnergyDefinition?.techniques?.length ? (
                  <details className="energy-techniques">
                    <summary>
                      Técnicas automáticas: {availableEnergyTechniques.length} disponíveis
                    </summary>
                    <ul>
                      {activeEnergyDefinition.techniques.map((technique) => (
                        <li key={technique.id}>
                          <span>{technique.action.name}</span>
                          <small>
                            {availableTechniqueIds.has(technique.id)
                              ? 'Desbloqueada · usada automaticamente em combate'
                              : 'Bloqueada · afinidade, maestria ou reino pendente'}
                            {technique.requiredMastery
                              ? ` · Maestria exigida: ${Object.entries(technique.requiredMastery)
                                  .map(
                                    ([affinity, amount]) =>
                                      `${affinity} ${Math.max(1, Math.floor(amount * prodigyBenefits.requirementMultiplier))}`,
                                  )
                                  .join(', ')}`
                              : ''}
                            {technique.action.requiredLevel
                              ? ` · Nível exigido: ${Math.max(1, Math.floor(technique.action.requiredLevel * prodigyBenefits.requirementMultiplier))}`
                              : ''}
                            {technique.action.cost
                              ? ` · ${technique.action.cost.amount} ${localizedStatLabel(technique.action.cost.resource)}`
                              : ''}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                <div className="energy-bars" aria-label={t('character.energyReserves')}>
                  {Object.entries({
                    ...character.energy.reserves,
                    ...(character.energy.affinity === 'mana' &&
                    !Object.hasOwn(character.energy.reserves, 'mana')
                      ? { mana: (character.attributes.energetic.mana ?? 0) * 10 }
                      : {}),
                    ...(character.energy.affinity === 'aura' &&
                    !Object.hasOwn(character.energy.reserves, 'aura')
                      ? { aura: character.attributes.energetic.chi ?? 0 }
                      : {}),
                  })
                    .filter(([id]) => isEnergyResourceAvailable(character.energy.affinity, id))
                    .map(([id, amount]) => (
                      <div key={id}>
                        <span>{localizedStatLabel(id)}</span>
                        <strong>{amount}</strong>
                      </div>
                    ))}
                </div>
              </section>
            </div>
          </>
        ) : characterView === 'equipment' ? (
          <>
            <section className="panel equipment-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{t('character.equipmentSlots')}</p>
                  <h2>{t('character.equippedBuild')}</h2>
                </div>
              </div>
              <div className="equipment-grid">
                {slots.map((slot) => {
                  const itemId = character.equipment[slot.id];
                  return (
                    <div className={`equipment-slot ${itemId ? 'filled' : ''}`} key={slot.id}>
                      <span>{slot.label}</span>
                      <strong>
                        {typeof itemId === 'string'
                          ? (activeContent.items.get(itemId)?.name ?? itemId)
                          : t('character.empty')}
                      </strong>
                      {typeof itemId === 'string' && (
                        <button
                          className="quiet-button"
                          onClick={() =>
                            void updateCharacterAction((current) =>
                              unequipItem(current, activeContent, slot.id),
                            )
                          }
                          type="button"
                        >
                          Remover
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
            <PhaseTwoPanels
              state={activeState}
              content={activeContent}
              clock={clock}
              updateCharacter={updateCharacterAction}
              onCraft={craftRecipeAction}
              view="forge"
            />
          </>
        ) : characterView === 'inventory' ? (
          <section className="panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{t('character.unlimited')}</p>
                <h2>{t('character.inventory')}</h2>
              </div>
              <span className="muted">
                {Object.keys(character.inventory).length} {t('character.types')}
              </span>
            </div>
            <div className="inventory-toolbar">
              <label>
                {t('character.inventorySearch')}
                <input
                  value={inventorySearch}
                  onChange={(event) => setInventorySearch(event.target.value)}
                  placeholder={t('character.inventoryPlaceholder')}
                />
              </label>
              <GameSelect
                id="inventory-sort"
                label={t('character.sort')}
                value={inventorySort}
                options={[
                  { value: 'name', label: t('character.sort.name') },
                  { value: 'quantity', label: t('character.sort.quantity') },
                ]}
                onChange={setInventorySort}
              />
            </div>
            {categories.length ? (
              <ul className="inventory-list">
                {categories.map(([itemId, quantity]) => {
                  const item = activeContent.items.get(itemId);
                  const consumable = item?.consumable;
                  const digestion = activeRace?.racialMechanics?.organicDigestion;
                  const digestible =
                    digestion !== undefined && item?.properties?.includes(digestion.itemProperty);
                  const needUnavailable =
                    consumable?.effect === 'satisfy-racial-need' &&
                    !activeRace?.racialMechanics?.needs.some(
                      (need) => need.id === consumable.needId && need.itemId === itemId,
                    );
                  const statusTreatmentUnavailable =
                    consumable?.effect === 'remove-statuses' &&
                    !persistentCombatEffects.some(({ id }) => consumable.statusIds.includes(id));
                  return (
                    <li key={itemId}>
                      <span>
                        <strong>{item?.name ?? itemId}</strong>
                        <small>{item?.description ?? itemId}</small>
                      </span>
                      <strong>×{quantity}</strong>
                      {consumable && (
                        <button
                          className="quiet-button"
                          type="button"
                          aria-label={`Usar ${item?.name ?? itemId}`}
                          disabled={quantity < 1 || needUnavailable || statusTreatmentUnavailable}
                          onClick={() => consumeItemAction(itemId)}
                        >
                          Usar
                        </button>
                      )}
                      {digestible && (
                        <button
                          className="quiet-button"
                          type="button"
                          aria-label={`Digerir ${item!.name}`}
                          disabled={quantity < 1}
                          onClick={() => consumeItemAction(itemId, 'digest')}
                        >
                          Digerir
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="empty-state">{t('character.emptyInventory')}</p>
            )}
          </section>
        ) : characterView === 'skills' ? (
          <section className="panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{t('character.skillDevelopment')}</p>
                <h2>{t('character.skills')}</h2>
              </div>
            </div>
            <div className="skill-grid">
              {[...activeContent.skills.values()].map((skill) => {
                const progress = character.skills[skill.id];
                const experiencePerLevel = skill.experiencePerLevel ?? 100;
                return (
                  <article className="skill-card" key={skill.id}>
                    <span className="skill-glyph">✦</span>
                    <h3>{skill.name}</h3>
                    <p>{skill.description}</p>
                    <div className="arcane-progress">
                      <svg viewBox="0 0 100 8" preserveAspectRatio="none">
                        <rect x="0" y="1" width="100" height="6" rx="3" />
                        <rect
                          className="progress-fill"
                          x="0"
                          y="1"
                          width={`${Math.min(100, ((progress?.experience ?? 0) / experiencePerLevel) * 100)}%`}
                          height="6"
                          rx="3"
                        />
                      </svg>
                    </div>
                    <p className="muted">
                      {t('common.level')} {progress?.level ?? 0} · {progress?.experience ?? 0} /{' '}
                      {experiencePerLevel} XP
                    </p>
                    {(skill.milestones?.length ?? 0) > 0 && (
                      <details className="skill-milestones">
                        <summary>{t('character.skill.milestones')}</summary>
                        <ul>
                          {skill.milestones?.map((milestone) => {
                            const unlocked = (progress?.level ?? 0) >= milestone.level;
                            return (
                              <li key={`${skill.id}:${milestone.level}`}>
                                <strong>
                                  {milestone.name} · {t('common.level')} {milestone.level} ·{' '}
                                  {unlocked
                                    ? t('character.skill.unlocked')
                                    : t('character.skill.locked')}
                                </strong>
                                {milestone.description && <span>{milestone.description}</span>}
                              </li>
                            );
                          })}
                        </ul>
                      </details>
                    )}
                  </article>
                );
              })}
            </div>
            {activeContent.skills.size === 0 && (
              <p className="empty-state">{t('character.noSkills')}</p>
            )}
          </section>
        ) : characterView === 'implants' ? (
          <section className="panel implant-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Alquimia e cirurgia</p>
                <h2>Implantes alquímicos</h2>
              </div>
              <span className="level-badge">
                Carga {implantLoad} / {implantCapacity}
              </span>
            </div>
            <p>
              Síndrome de Dédalo:{' '}
              <strong>{getDedalusSyndrome(implantLoad, implantCapacity)}</strong>. Cada instalação
              custa 10.000 Fragmentos; exceder a capacidade é permitido e registra a consequência
              correspondente.
            </p>
            <div className="skill-grid">
              {implantCatalog.map((implant) => {
                const owned = character.inventory[implant.deviceItemId] ?? 0;
                const alreadyInstalled = installedImplantIds.has(implant.id);
                const broken = brokenImplantIds.has(implant.id);
                return (
                  <article className="skill-card" key={implant.id}>
                    <span className="skill-glyph">✦</span>
                    <h3>{implant.name}</h3>
                    <p>{String(implant.description ?? '')}</p>
                    <p className="muted">
                      {String(implant.rank)} · Carga {implant.charge} · Dispositivo: {owned} ·
                      Compra:{' '}
                      {Number(implant.acquisitionPriceFragments ?? 0).toLocaleString('pt-BR')}{' '}
                      Fragmentos · Cirurgia: 10.000 Fragmentos
                    </p>
                    {implant.implementedEffects.length > 0 && (
                      <p className="muted">
                        Em funcionamento: {implant.implementedEffects.join(', ')}.
                      </p>
                    )}
                    {implant.pendingEffects.length > 0 && (
                      <p className="muted">Pendente: {implant.pendingEffects.join(' ')}</p>
                    )}
                    {broken && (
                      <p className="muted">
                        Quebrado. Remoção disponível sem custo como adaptação; a documentação não
                        define taxa cirúrgica para remoção.
                      </p>
                    )}
                    <button
                      className={owned > 0 && !alreadyInstalled ? 'primary-button' : 'quiet-button'}
                      type="button"
                      disabled={
                        (alreadyInstalled && !broken) ||
                        (!broken && owned > 0 && fragmentBalance < 10_000)
                      }
                      onClick={() => {
                        if (broken) {
                          void updateCharacterAction((current) =>
                            removeBrokenImplant(current, activeContent, implant.id),
                          ).catch(() => undefined);
                        } else if (owned < 1) {
                          setTab('activities');
                          setActivityCategory('market');
                        } else {
                          installImplantAction(implant.id);
                        }
                      }}
                    >
                      {broken
                        ? 'Remover implante quebrado'
                        : alreadyInstalled
                          ? 'Instalado'
                          : owned > 0
                            ? 'Instalar'
                            : 'Adquirir na Loja de Fragmentos'}
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        ) : characterView === 'forge' ? (
          <PhaseTwoPanels
            state={activeState}
            content={activeContent}
            clock={clock}
            updateCharacter={updateCharacterAction}
            onCraft={craftRecipeAction}
            view="forge"
          />
        ) : (
          <PhaseTwoPanels
            state={activeState}
            content={activeContent}
            clock={clock}
            updateCharacter={updateCharacterAction}
            onCraft={craftRecipeAction}
            view="nodes"
          />
        )}
      </section>
    );
  };

  const missionForChangelog = useMemo(
    () =>
      Object.fromEntries(
        bundledChangelogs.map((release) => [
          release.version,
          Object.values(release.changes).flat(),
        ]),
      ),
    [],
  );
  const screen = settingsOpen ? (
    <SettingsScreen
      settings={deviceSettings}
      updateSettings={updateSettings}
      version={APPLICATION_VERSION}
      build={import.meta.env.MODE}
      characters={profiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        level: profile.level,
        active: profile.id === character?.id,
      }))}
      backups={backups}
      mods={mods as InstalledModSummary[]}
      logs={logs}
      logLevel={logLevel}
      logSubsystem={logSubsystem}
      updateMessage={updateMessage || statusMessage}
      onBack={() => setSettingsOpen(false)}
      onCreateCharacter={(newName) => runSafely(() => createCharacterFromSettings(newName))}
      onSwitchCharacter={(id) => runSafely(() => switchCharacter(id))}
      onResetCharacter={() => runSafely(resetCharacter)}
      onDeleteCharacter={() => runSafely(deleteCharacter)}
      onExportSave={() => runSafely(exportSave)}
      onCreateBackup={() => runSafely(createBackup)}
      onRestoreBackup={(id) => runSafely(() => restoreBackup(id))}
      onImportSave={(file) => runSafely(() => importSave(file))}
      onImportMod={(file) => runSafely(() => importMod(file))}
      onToggleMod={toggleMod}
      onRemoveMod={removeMod}
      onNotificationPermission={async () => {
        try {
          if (!Capacitor.isNativePlatform()) throw new Error(t('settings.notification.nativeOnly'));
          await requestLocalNotificationPermission();
          setNotificationPermissionRevision((revision) => revision + 1);
          setStatusMessage(t('settings.notification.permissionUpdated'));
        } catch (error) {
          setErrorMessage(
            error instanceof Error ? error.message : t('settings.notification.permissionError'),
          );
        }
      }}
      onCheckUpdates={checks}
      onDebugAction={(action) => runSafely(() => debugAction(action))}
      onLogFilter={(level, subsystem) => {
        setLogLevel(level);
        setLogSubsystem(subsystem);
      }}
      onCopyLogs={() =>
        runSafely(async () => {
          if (!navigator.clipboard) throw new Error(t('settings.logs.copyUnavailable'));
          await navigator.clipboard.writeText(logs.join('\n'));
          setStatusMessage(t('settings.logs.copied'));
        })
      }
      onExportLogs={() =>
        runSafely(() =>
          exportTextFile('eternity-realms-logs.txt', logs.join('\n'), 'Logs do Eternity Realms'),
        )
      }
      changelog={missionForChangelog}
      visuals={atelierVisuals}
      audioCues={atelierAudioCues}
      onOpenChangelog={openChangelog}
    />
  ) : tab === 'home' ? (
    home()
  ) : tab === 'activities' ? (
    activities()
  ) : tab === 'combat' ? (
    combat()
  ) : tab === 'missions' ? (
    missions()
  ) : (
    characterScreen()
  );

  return (
    <main className="game-app" onClickCapture={saveRouteScroll}>
      <header className="game-header">
        <div className="brand-lockup">
          <span className="brand-sigil" aria-hidden="true">
            <RouteSigil />
          </span>
          <div className="brand-copy">
            <p className="eyebrow">{t('app.subtitle')}</p>
            <h1>{t('app.wordmark')}</h1>
          </div>
        </div>
        <div className="header-actions">
          <span className="offline-indicator" aria-label={t('common.offline')}>
            <i /> {t('common.local')}
          </span>
          <button
            className="quiet-button"
            aria-label={t('session.updateProgress')}
            onClick={() => void refresh().catch(() => undefined)}
            type="button"
          >
            {t('session.refresh')}
          </button>
          <button
            className="icon-button"
            aria-label={t('app.settings')}
            onClick={() => {
              setSettingsOpen(true);
              void runSafely(refreshBackups);
            }}
            type="button"
          >
            <Icon name="settings" />
          </button>
        </div>
      </header>
      <div className="game-content" ref={gameContentRef}>
        <AppError message={settingError || errorMessage} />
        {statusMessage && (
          <p className="status-banner" role="status">
            {statusMessage}
          </p>
        )}
        {state === null && !settingsOpen ? (
          <section className="screen-stack">
            <div className="panel loading-panel">
              <OrbitMark />
              <p>{t('app.loading')}</p>
            </div>
          </section>
        ) : (
          <Suspense
            fallback={
              <section className="screen-stack" aria-live="polite">
                <div className="panel loading-panel">
                  <OrbitMark />
                  <p>{t('common.loading')}</p>
                </div>
              </section>
            }
          >
            {screen}
          </Suspense>
        )}
      </div>
      <AppTabs
        active={settingsOpen ? 'home' : tab}
        onChange={(next) => {
          setSettingsOpen(false);
          setTab(next);
        }}
      />
      {showChangelog && (
        <div className="news-scrim">
          <section
            className="news-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="news-heading"
          >
            <div className="section-heading">
              <div>
                <p className="eyebrow">
                  {t('common.releaseVersion')} {unseenNotes.at(-1)!.version}
                </p>
                <h2 id="news-heading">{t('settings.changelog.heading')}</h2>
              </div>
              <button
                className="icon-button"
                aria-label={t('common.closeNews')}
                onClick={closeChangelog}
                type="button"
              >
                ×
              </button>
            </div>
            {unseenNotes.map((release) => (
              <article className="release-note" key={release.version}>
                <h3>
                  {release.version} <time dateTime={release.date}>{release.date}</time>
                </h3>
                {Object.entries(release.changes).map(([category, values]) =>
                  values.length ? (
                    <section key={category}>
                      <p className="eyebrow">
                        {t(changelogCategoryKeys[category as keyof typeof changelogCategoryKeys])}
                      </p>
                      <ul>
                        {values.map((entry) => (
                          <li key={entry}>{entry}</li>
                        ))}
                      </ul>
                    </section>
                  ) : null,
                )}
              </article>
            ))}
            <button className="primary-button" onClick={closeChangelog} type="button">
              {t('common.continue')}
            </button>
          </section>
        </div>
      )}
    </main>
  );
}
