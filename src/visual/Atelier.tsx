import { animate } from 'animejs';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { loadOfficialContent } from '../content/registry';
import type { AudioCueDefinition, VisualAssetDefinition } from '../content/visual-schema';
import type { DeviceSettings } from '../app/device-settings';
import { proceduralAudio } from './audio-engine';
import { createSemanticPalette, GOLDEN_FRONTIER } from './palette';
import { encodeSvg, createSpriteMarkup } from './sprite-atlas';
import { generateScene, SCENE_GENERATOR_VERSION } from './scene-generator';
import { SceneViewport } from './SceneViewport';
import {
  GameButton,
  GameDialog,
  GameGlyph,
  GamePanel,
  GameProgress,
  GameSwitch,
} from './GameComponents';
import { GameSelect } from '../app/GameSelect';
import {
  ART_FAMILIES,
  type ArtFamily,
  type BiomeId,
  type RenderMetrics,
  type TimeOfDay,
} from './types';
import { resolveFamilyAsset } from './asset-library';
import {
  getServerPaletteMode,
  getSystemPaletteMode,
  subscribeSystemPaletteMode,
} from './palette-mode';

type AtelierTab = 'landscape' | 'library' | 'sound';

const BIOMES: Array<{ id: BiomeId; label: string }> = [
  { id: 'frontier', label: 'Fronteira dourada' },
  { id: 'elderglen', label: 'Bosque ancestral' },
  { id: 'ruins', label: 'Reino em ruínas' },
  { id: 'highlands', label: 'Altas cristas' },
  { id: 'riverlands', label: 'Terras do rio' },
];

const TIMES: Array<{ id: TimeOfDay; label: string }> = [
  { id: 'daylight', label: 'Dia claro' },
  { id: 'sunset', label: 'Pôr do sol' },
  { id: 'night', label: 'Noite estrelada' },
];

const FAMILY_LABELS: Record<ArtFamily, string> = {
  equipment: 'Equipamentos',
  resources: 'Recursos',
  characters: 'Personagens',
  creatures: 'Criaturas',
  energies: 'Energias',
  effects: 'Efeitos',
  buildings: 'Edificações',
  terrain: 'Terrenos',
  symbols: 'Símbolos',
  ornamentation: 'Ornamentação',
};

const THEMES = [
  ['Forest Charcoal', GOLDEN_FRONTIER.forestCharcoal],
  ['Woodland Green', GOLDEN_FRONTIER.woodlandGreen],
  ['Wild Sage', GOLDEN_FRONTIER.wildSage],
  ['Ancient Oak', GOLDEN_FRONTIER.ancientOak],
  ['Frontier Gold', GOLDEN_FRONTIER.frontierGold],
  ['Warm Parchment', GOLDEN_FRONTIER.warmParchment],
] as const;

function freshSeed(): string {
  const fragment =
    typeof crypto !== 'undefined' && 'getRandomValues' in crypto
      ? Array.from(crypto.getRandomValues(new Uint16Array(2)), (part) => part.toString(16)).join('')
      : Math.floor(Math.random() * 0xffff_ffff).toString(16);
  return `frontier-${fragment}`;
}

function familyLabel(family: string): string {
  return (
    FAMILY_LABELS[family] ??
    family.replace(/[_:.-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  );
}

export function Atelier({
  settings,
  updateSettings,
  visuals,
  audioCues,
}: {
  settings: DeviceSettings;
  updateSettings: (update: (current: DeviceSettings) => DeviceSettings) => void;
  visuals?: VisualAssetDefinition[];
  audioCues?: AudioCueDefinition[];
}) {
  const fallbackContent = useMemo(
    () => (visuals === undefined || audioCues === undefined ? loadOfficialContent() : null),
    [audioCues, visuals],
  );
  const visualDefinitions = useMemo(
    () => visuals ?? [...fallbackContent!.visuals.values()],
    [visuals, fallbackContent],
  );
  const cueDefinitions = useMemo(
    () => audioCues ?? [...fallbackContent!.audioCues.values()],
    [audioCues, fallbackContent],
  );
  const [tab, setTab] = useState<AtelierTab>('landscape');
  const [biome, setBiome] = useState<BiomeId>('frontier');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('daylight');
  const [seed, setSeed] = useState('frontier-2026');
  const [seedDraft, setSeedDraft] = useState('frontier-2026');
  const [family, setFamily] = useState<ArtFamily>('equipment');
  const [playing, setPlaying] = useState(true);
  const [componentPreview, setComponentPreview] = useState(false);
  const [previewSwitch, setPreviewSwitch] = useState(true);
  const systemMode = useSyncExternalStore(
    subscribeSystemPaletteMode,
    getSystemPaletteMode,
    getServerPaletteMode,
  );
  const paletteMode = settings.theme === 'system' ? systemMode : settings.theme;
  const [metrics, setMetrics] = useState<RenderMetrics>({
    backend: 'canvas-2d',
    fps: 0,
    frameTimeMs: 0,
    particleCount: 0,
    generationTimeMs: 0,
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const palette = useMemo(() => createSemanticPalette(paletteMode), [paletteMode]);
  const scene = useMemo(
    () => generateScene({ seed, biome, timeOfDay }, visualDefinitions, cueDefinitions),
    [seed, biome, timeOfDay, visualDefinitions, cueDefinitions],
  );
  const visibleAssets = useMemo(
    () => visualDefinitions.filter((asset) => asset.family === family),
    [visualDefinitions, family],
  );
  const families = useMemo(
    () => [
      ...new Set<ArtFamily>([...ART_FAMILIES, ...visualDefinitions.map((asset) => asset.family)]),
    ],
    [visualDefinitions],
  );

  useEffect(() => {
    proceduralAudio.configure({
      musicEnabled: settings.musicEnabled,
      effectsEnabled: settings.effectsEnabled,
      musicVolume: settings.musicVolume,
      effectsVolume: settings.effectsVolume,
    });
  }, [
    settings.effectsEnabled,
    settings.effectsVolume,
    settings.musicEnabled,
    settings.musicVolume,
  ]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || settings.motion !== 'full') return;
    const entrance = animate(panel, {
      opacity: [0.78, 1],
      translateY: ['5px', '0px'],
      duration: 260,
      ease: 'out(3)',
    });
    return () => {
      entrance.revert();
    };
  }, [tab, settings.motion]);

  const tryCue = (cue: AudioCueDefinition) => void proceduralAudio.preview(cue);
  const startCue = (cue: AudioCueDefinition) => void proceduralAudio.startMusic(cue);
  const closeComponentPreview = useCallback(() => setComponentPreview(false), []);

  return (
    <section className="atelier" aria-label="Ateliê audiovisual de Eternity Realms">
      <div className="atelier-intro">
        <span className="atelier-seal" aria-hidden="true">
          ✦
        </span>
        <div>
          <p className="eyebrow">The Tactical Codex · Golden Frontier</p>
          <p>{'Um ateliê jogável para explorar a linguagem audiovisual do mundo.'}</p>
        </div>
      </div>

      <div className="atelier-tabs" role="tablist" aria-label="Ferramentas do ateliê">
        {(
          [
            ['landscape', 'Diorama vivo'],
            ['library', 'Biblioteca de formas'],
            ['sound', 'Partitura procedural'],
          ] as const
        ).map(([id, label]) => (
          <GameButton
            key={id}
            variant="quiet"
            className="atelier-tab-button"
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </GameButton>
        ))}
      </div>

      <div className="atelier-content" ref={panelRef}>
        {tab === 'landscape' && (
          <div className="atelier-landscape">
            <div className="atelier-controls">
              <GameSelect
                id="atelier-biome"
                label="Região"
                value={biome}
                options={BIOMES.map((entry) => ({ value: entry.id, label: entry.label }))}
                onChange={(value) => setBiome(value as BiomeId)}
              />
              <GameSelect
                id="atelier-time"
                label="Hora do mundo"
                value={timeOfDay}
                options={TIMES.map((entry) => ({ value: entry.id, label: entry.label }))}
                onChange={(value) => setTimeOfDay(value as TimeOfDay)}
              />
              <label className="atelier-seed">
                Semente do mundo
                <span className="atelier-seed-control">
                  <input
                    value={seedDraft}
                    onChange={(event) => setSeedDraft(event.target.value)}
                    onBlur={() => {
                      const nextSeed = seedDraft.trim();
                      if (nextSeed) {
                        setSeedDraft(nextSeed);
                        setSeed(nextSeed);
                      }
                    }}
                    aria-label="Semente do mundo"
                    aria-invalid={!seedDraft.trim()}
                    aria-describedby={seedDraft.trim() ? undefined : 'atelier-seed-error'}
                  />
                  <GameButton
                    type="button"
                    variant="quiet"
                    className="quiet-button"
                    onClick={() => {
                      const nextSeed = freshSeed();
                      setSeedDraft(nextSeed);
                      setSeed(nextSeed);
                    }}
                  >
                    Nova
                  </GameButton>
                </span>
                {!seedDraft.trim() && (
                  <span id="atelier-seed-error" className="atelier-seed-warning" role="status">
                    A semente não pode ficar vazia. O diorama mantém a última semente válida.
                  </span>
                )}
              </label>
            </div>

            <div className="diorama-frame">
              <div className="diorama-caption">
                <span>FRONTEIRA · {biome.toUpperCase()}</span>
                <span>✦ {timeOfDay.toUpperCase()}</span>
              </div>
              <SceneViewport
                scene={scene}
                palette={palette}
                effectsIntensity={settings.effectsIntensity}
                motion={playing ? settings.motion : 'off'}
                onMetrics={setMetrics}
              />
              <div className="diorama-footer">
                <span>{scene.buildings.length} construções</span>
                <span>{scene.trees.length} árvores</span>
                <GameButton
                  type="button"
                  variant="quiet"
                  className="quiet-button"
                  onClick={() => setPlaying((active) => !active)}
                >
                  {playing ? 'Pausar efeitos' : 'Retomar efeitos'}
                </GameButton>
              </div>
            </div>

            <GamePanel className="frontier-palette" aria-label="Paleta Golden Frontier">
              <h3>Golden Frontier</h3>
              <div className="palette-swatches">
                {THEMES.map(([name, color]) => (
                  <div className="palette-swatch" key={name}>
                    <span style={{ backgroundColor: color }} />
                    <strong>{name}</strong>
                    <code>{color}</code>
                  </div>
                ))}
              </div>
            </GamePanel>
            <div className="atelier-effect-meter">
              <span>Força das partículas · {settings.effectsIntensity}%</span>
              <GameProgress label="Intensidade das partículas" value={settings.effectsIntensity} />
            </div>

            <details className="atelier-inspector">
              <summary>Informações avançadas do diorama</summary>
              <dl>
                <div>
                  <dt>Semente</dt>
                  <dd>{scene.seed}</dd>
                </div>
                <div>
                  <dt>Gerador</dt>
                  <dd>{scene.generatorVersion}</dd>
                </div>
                <div>
                  <dt>Parâmetros</dt>
                  <dd>
                    {scene.width} × {scene.height} · {scene.biome} · {scene.timeOfDay} · árvores{' '}
                    {scene.trees.length} · assets {scene.assets.length}
                  </dd>
                </div>
                <div>
                  <dt>Backend</dt>
                  <dd>{metrics.backend === 'pixi-webgl' ? 'PixiJS · WebGL' : 'Canvas 2D'}</dd>
                </div>
                <div>
                  <dt>Quadros</dt>
                  <dd>
                    {metrics.fps} FPS · {metrics.frameTimeMs.toFixed(1)} ms/frame
                  </dd>
                </div>
                <div>
                  <dt>Partículas</dt>
                  <dd>{metrics.particleCount} ativas</dd>
                </div>
                <div>
                  <dt>Tempo de geração</dt>
                  <dd>{scene.generationTimeMs.toFixed(2)} ms</dd>
                </div>
              </dl>
            </details>
          </div>
        )}

        {tab === 'library' && (
          <div className="atelier-library">
            <p className="atelier-lede">
              Uma gramática procedural compartilhada alimenta ícones, personagens, criaturas, itens,
              cenários e ornamentos. Conteúdo oficial e mods usam o mesmo catálogo.
            </p>
            <GameButton
              variant="etched"
              className="component-preview-trigger"
              type="button"
              onClick={() => setComponentPreview(true)}
            >
              Abrir a mesa de componentes
            </GameButton>
            <div className="atelier-family-rail" role="tablist" aria-label="Famílias de assets">
              {families.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  role="tab"
                  aria-selected={family === entry}
                  onClick={() => setFamily(entry)}
                >
                  <img
                    src={encodeSvg(
                      createSpriteMarkup(resolveFamilyAsset(entry, visualDefinitions), palette),
                    )}
                    alt=""
                  />
                  <span>{familyLabel(entry)}</span>
                </button>
              ))}
            </div>
            <div className="atelier-asset-grid">
              {visibleAssets.map((asset) => (
                <article className="asset-card" key={asset.id}>
                  <div
                    className="asset-sprite"
                    style={
                      {
                        '--asset-color':
                          (palette as unknown as Record<string, string>)[asset.paletteRole] ??
                          palette.gold,
                      } as CSSProperties
                    }
                  >
                    <GameGlyph
                      title={asset.name}
                      src={encodeSvg(createSpriteMarkup(asset, palette))}
                      size="large"
                    />
                    <span className="asset-spark" aria-hidden="true">
                      ✦
                    </span>
                  </div>
                  <strong>{asset.name}</strong>
                  <small>
                    {asset.motif} · {asset.silhouette}
                  </small>
                  <code>{asset.id}</code>
                </article>
              ))}
              {visibleAssets.length === 0 && (
                <p className="empty-state">Nenhum asset desta família está ativo.</p>
              )}
            </div>
            <details className="atelier-inspector">
              <summary>Receita e origem dos assets</summary>
              <p>
                As formas são vetores geométricos gerados localmente pelo motivo, família, papel
                cromático e seedOffset. Packs de mods podem incluir o mesmo schema e substituir
                qualquer identificador.
              </p>
              <p>
                Catálogo ativo: {visualDefinitions.length} sprites ·{' '}
                {new Set(visualDefinitions.map((asset) => asset.family)).size} famílias · versão do
                gerador {SCENE_GENERATOR_VERSION}
              </p>
            </details>
          </div>
        )}

        {tab === 'sound' && (
          <div className="atelier-sound">
            <p className="atelier-lede">
              Motivos em escalas modais, sequenciados em tempo real. O sintetizador só inicia depois
              de uma ação sua; nenhuma gravação ou conexão é necessária.
            </p>
            <div className="sound-settings-strip">
              <label className="sound-toggle">
                <input
                  type="checkbox"
                  checked={settings.musicEnabled}
                  onChange={() =>
                    updateSettings((current) => ({
                      ...current,
                      musicEnabled: !current.musicEnabled,
                    }))
                  }
                />
                Música
              </label>
              <label className="sound-toggle">
                <input
                  type="checkbox"
                  checked={settings.effectsEnabled}
                  onChange={() =>
                    updateSettings((current) => ({
                      ...current,
                      effectsEnabled: !current.effectsEnabled,
                    }))
                  }
                />
                Efeitos
              </label>
              <button
                type="button"
                className="quiet-button"
                onClick={() => proceduralAudio.stopMusic()}
              >
                Silenciar trilha
              </button>
            </div>
            <div className="sound-cue-grid">
              {cueDefinitions.map((cue) => (
                <article className="sound-cue" key={cue.id}>
                  <span className={`sound-mark sound-mark-${cue.kind}`} aria-hidden="true">
                    {cue.kind === 'music'
                      ? '♫'
                      : cue.kind === 'combat'
                        ? '⚔'
                        : cue.kind === 'reward'
                          ? '✦'
                          : '◈'}
                  </span>
                  <div>
                    <strong>{cue.name}</strong>
                    <small>
                      {cue.kind} · {cue.scale} · {cue.tempo} BPM · {cue.instrument}
                    </small>
                  </div>
                  {cue.kind === 'music' ? (
                    <button
                      type="button"
                      className="quiet-button"
                      disabled={!settings.musicEnabled}
                      onClick={() => startCue(cue)}
                    >
                      Tocar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="quiet-button"
                      disabled={!settings.effectsEnabled}
                      onClick={() => tryCue(cue)}
                    >
                      Ouvir
                    </button>
                  )}
                </article>
              ))}
            </div>
            <details className="atelier-inspector">
              <summary>Parâmetros do sintetizador</summary>
              <p>
                Tone.js Web Audio · escalas dorian, lydian, aeolian, pentatonic e major ·
                sequenciamento em grade de colcheias · contexto de áudio suspenso em segundo plano ·
                volumes independentes configuráveis.
              </p>
              <p>
                {cueDefinitions.length} motivos ativos. Os mods podem registrar novos motivos e
                instrumentações permitidas pelo schema local.
              </p>
            </details>
          </div>
        )}
      </div>
      <GameDialog
        open={componentPreview}
        title="Mesa de componentes"
        onClose={closeComponentPreview}
      >
        <div className="component-preview">
          <p>
            Controles de toque com ornamentos vetoriais, leitura clara e respostas táteis por forma
            e cor.
          </p>
          <GameSwitch
            label="Barreira rúnica ativa"
            checked={previewSwitch}
            onToggle={() => setPreviewSwitch((value) => !value)}
          />
          <div>
            <span>Maestria de trilha · 68%</span>
            <GameProgress label="Maestria de trilha" value={68} />
          </div>
          <div className="component-preview-actions">
            <GameButton variant="primary" type="button" onClick={() => setPreviewSwitch(true)}>
              Forjar vínculo
            </GameButton>
            <GameButton variant="quiet" type="button" onClick={closeComponentPreview}>
              Fechar
            </GameButton>
          </div>
        </div>
      </GameDialog>
    </section>
  );
}
