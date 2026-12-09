import type { CombatState } from '../combat/types';
import type { LootDrop } from '../combat/loot';

export interface PhysicalAttributes {
  vigor: number;
  resistance: number;
  speed: number;
  dexterity: number;
  precision: number;
  strength: number;
  [key: string]: number;
}

export type RacialTalentEffect =
  | { type: 'attribute_bonus'; attributeId: string; amount: number }
  | { type: 'training_multiplier'; attributeId: string; multiplier: number }
  | { type: 'skill_experience_multiplier'; skillId: string; multiplier: number }
  | {
      type: 'combat_action';
      action: {
        kind: 'attack' | 'magic' | 'heal';
        target: 'enemy' | 'lowest_enemy_hp' | 'ally' | 'lowest_ally_hp' | 'self';
        amount: number;
        status?: { id: string; category: string; potency: number; counter: number };
      };
    };

export type RacialTalentCombatAction = Extract<RacialTalentEffect, { type: 'combat_action' }>;

export interface RacialTalent {
  id: string;
  slotId: string;
  name: string;
  description: string;
  effect: RacialTalentEffect;
}

export type PhysicalAttributeId =
  'vigor' | 'resistance' | 'speed' | 'dexterity' | 'precision' | 'strength';
export type FeralSocialMode = 'pack_need' | 'solitary_habit';
export type CharacterGenderIdentity = 'woman' | 'man' | 'nonbinary' | 'unspecified';

export interface EnergyActionRestrictions {
  forbiddenProperties?: string[];
  forbiddenResources?: string[];
  exemptProperties?: string[];
}

export interface FeralProfile {
  animal: string;
  bodyDescription: string;
  bodyAttribute: PhysicalAttributeId;
  bodyBonus: number;
  abilityName: string;
  abilityDescription: string;
  attackAttribute: 'strength' | 'dexterity' | 'precision';
  socialMode: FeralSocialMode;
  intimateCompanionIds: string[];
}

export interface Character {
  id: string;
  name: string;
  /** Player-selected identity; optional on disk so saves from before identity selection still load. */
  genderIdentity?: CharacterGenderIdentity;
  raceId: string;
  classId: string;
  level: number;
  experience: { current: number; total: number };
  attributes: { physical: PhysicalAttributes; energetic: Record<string, number> };
  energy: {
    affinity: string;
    affinities?: string[];
    unaffiliatedStage?: 'incomplete' | 'celestial-restriction';
    /** Per-energy progression counters used by declarative techniques. */
    mastery?: Record<string, number>;
    /** The Aura manifestation is unique to the character, but uses one of six source styles. */
    auraEgoStyle?: 'emitter' | 'defensive' | 'offensive' | 'controller' | 'utility' | 'pacifist';
    /** Player-authored identity and status composition for the character's unique Ego. */
    auraEgo?: {
      name: string;
      description: string;
      effects: Array<{ id: string; category: string; potency: number; counter: number }>;
    };
    /** Equal to Heavens concealment changes only how Aura density is perceived. */
    auraDensityConcealed?: boolean;
    auraSuperego?: boolean;
    auraFeats?: {
      illuminatedVictory?: boolean;
      egoDuels?: number;
      strongerManaVictory?: boolean;
    };
    reserves: Record<string, number>;
  };
  /** Optional until the player claims one of the three documented Prodigy archetypes. */
  prodigy?: {
    archetype: 'intellectual' | 'emitter' | 'physical';
    unlockedAtLevel: number;
  };
  /** Currently selected form from the character's racial transformation registry. */
  racialForm?: string;
  /** Player-selected values for declarative racial combat preferences. */
  racialPreferences?: Record<string, string>;
  /** Element selected from the race's own elemental repertoire, if one is defined. */
  racialElement?: string;
  /** Region chosen as the spiritual anchor for location-bound racial traits. */
  racialAnchorRegionId?: string;
  /** Custom, persistent talents claimed from the character's declarative race slots. */
  racialTalents?: RacialTalent[];
  /** Player-authored Feral animal traits and the selected social instinct. */
  feralProfile?: FeralProfile;
  /** Player choices for data-driven racial attribute milestones, keyed by milestone registry ID. */
  racialAttributeChoices?: Record<string, string[]>;
  equipment: {
    head: string | null;
    chest: string | null;
    legs: string | null;
    hands: string | null;
    feet: string | null;
    primary: string | null;
    secondary: string | null;
    accessories: string[];
    [slot: string]: string | null | string[];
  };
  inventory: Record<string, number>;
  abilities: string[];
  /** Optional for backward compatibility with saves created before construction editing. */
  nodeLibrary?: NodeLibrary;
  skills: Record<
    string,
    { level: number; experience: number; extensions: Record<string, unknown> }
  >;
  activityState: 'idle' | 'active';
  extensions: Record<string, unknown>;
}

export interface SavedConstruction {
  id: string;
  graph: import('../nodes/graph').NodeGraph;
  equipped: boolean;
  updatedAt: number;
}

export interface NodeLibrary {
  schemaVersion: 1;
  unlockedNodeIds: string[];
  constructions: SavedConstruction[];
  /** User-selected order for equipped constructions; absent on older saves. */
  actionPriority?: string[];
}

export type SessionStatus = 'queued' | 'active' | 'completed' | 'cancelled';

export interface Session {
  id: string;
  activityId: string;
  /** User-selected duration before activity-specific speed modifiers; absent in legacy saves. */
  requestedDurationMs?: number;
  durationMs: number;
  status: SessionStatus;
  createdAt: number;
  startedAt?: number;
  /** Highest elapsed wall-clock progress observed; absent in legacy saves. */
  elapsedMs?: number;
  /** Monotonic wall-clock watermark used to make clock rollback harmless. */
  lastObservedAt?: number;
  finishedAt?: number;
  rewardId?: string;
}

interface EventBase {
  id: string;
  occurredAt: number;
}

export type DomainEvent =
  | (EventBase & { type: 'session.started'; sessionId: string; activityId: string })
  | (EventBase & { type: 'session.completed'; sessionId: string; activityId: string })
  | (EventBase & { type: 'session.cancelled'; sessionId: string; activityId: string })
  | (EventBase & { type: 'reward.granted'; sessionId: string; rewardId: string })
  | (EventBase & { type: 'experience.gained'; amount: number })
  | (EventBase & { type: 'level.increased'; level: number })
  | (EventBase & { type: 'skill.level_increased'; skillId: string; level: number })
  | (EventBase & { type: 'attribute.points_awarded'; amount: number })
  | (EventBase & {
      type: 'attribute.increased';
      attributeId: string;
      amount: number;
      total: number;
    })
  | (EventBase & { type: 'currency.earned'; currency: string; amount: number })
  | (EventBase & { type: 'item.acquired'; itemId: string; quantity: number })
  | (EventBase & { type: 'item.consumed'; itemId: string; quantity: number })
  | (EventBase & { type: 'status.applied'; statusId: string; sourceItemId: string })
  | (EventBase & { type: 'status.removed'; statusId: string; sourceItemId: string })
  | (EventBase & { type: 'racial.need.satisfied'; needId: string })
  | (EventBase & { type: 'racial.rest.satisfied'; needId: string })
  | (EventBase & {
      type: 'implant.installed';
      implantId: string;
      load: number;
      capacity: number;
      syndrome: 'none' | 'instability' | 'psychosis' | 'collapse';
    })
  | (EventBase & { type: 'resource.restored'; resource: string; amount: number })
  | (EventBase & { type: 'activity.completed'; activityId: string; sessionId: string })
  | (EventBase & { type: 'quest.completed'; expeditionId: string; sessionId: string })
  | (EventBase & { type: 'enemy.defeated'; enemyId: string; sessionId: string })
  | (EventBase & {
      type: 'enemy.banished';
      enemyId: string;
      destination: string;
      expiresAt: number;
      sessionId: string;
    })
  | (EventBase & { type: 'region.unlocked'; regionId: string })
  | (EventBase & { type: 'item.crafted'; itemId: string; quantity: number })
  | (EventBase & {
      type: 'expedition.completed';
      sessionId: string;
      expeditionId: string;
      kills: number;
      deaths: number;
    })
  | (EventBase & { type: 'node.unlocked'; nodeId: string; sessionId: string })
  | (EventBase & {
      type: 'racial.consciousness.restored';
      raceId: string;
      activityId: string;
    })
  | (EventBase & {
      type: 'mission.reward_claimed';
      missionId: string;
      periodKey: string;
    });

export interface ExpeditionCombatRecord {
  id: string;
  sessionId: string;
  expeditionId: string;
  seed: number;
  kills: number;
  deaths: number;
  experience: number;
  drops: LootDrop[];
  unlockedNodeIds: string[];
  virtualDurationMs: number;
  combats: CombatState[];
  completedAt: number;
}

export interface GameState {
  schemaVersion: 1;
  revision: number;
  character: Character | null;
  sessions: Session[];
  /** Active session first, followed by queued sessions. */
  queue: string[];
  events: DomainEvent[];
  processedEventIds: string[];
  /** Added with the mission system; older saves hydrate as an empty list. */
  missionClaims?: string[];
  /** Added without changing schemaVersion; older saves hydrate as an empty list. */
  combatRecords?: ExpeditionCombatRecord[];
  /** Enemy species temporarily absent from expedition pools after a world-clock banishment. */
  enemyBanishments?: Record<string, number>;
}
