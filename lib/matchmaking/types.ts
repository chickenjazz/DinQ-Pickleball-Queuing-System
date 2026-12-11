/**
 * Matchmaking engine types (docs/ARCHITECTURE.md §5.1).
 *
 * Ratings handed to the engine are on the *display* scale (2.0–5.0, same
 * units as the self-rating). Use `engineRating()` from ./rating to turn an
 * Elo-lite number into this scale. Keeping one scale makes the balance and
 * spread weights interpretable ("teams 3.4 vs 3.5") and matches the PLAN
 * acceptance target "average team-rating gap < 0.3".
 */

export type PlayerId = string;

/** Sorted "a|b" key for a pair of players (order independent). */
export type PairKey = string;

export type PlayerStatus = 'ready' | 'break';

export interface Candidate {
  playerId: PlayerId;
  /** Engine rating on the 2.0–5.0 display scale. */
  rating: number;
  /** Epoch ms: joined, last match ended, or shifted by the break freeze. */
  waitSince: number;
  gamesPlayed: number;
  /** Times passed over while ready (see `passedOverIds` on MatchPick). */
  sitOutsInARow: number;
  /** Defaults to 'ready'. Players on a court should not be passed at all. */
  status?: PlayerStatus;
  /** Active stack of 2 (persistent). Used when `EngineInput.stacks` is omitted. */
  pairId?: string;
  /** Active stack of 4 (one game). Used when `EngineInput.stacks` is omitted. */
  groupId?: string;
  /** Court-tag filter. Omitted = fits every court. */
  courtTagOk?: (tag: string | null | undefined) => boolean;
  /** Optional display name, used only in explanations. */
  name?: string;
}

export type StackKind = 'pair' | 'group';

/** An *active* (approved, not cancelled/completed) stack. */
export interface Stack {
  id: string;
  kind: StackKind;
  memberIds: PlayerId[];
}

export type UnitKind = 'solo' | 'pair' | 'group';

export interface Unit {
  /** solo: playerId; pair: "pair:<id>"; group: "group:<id>". */
  id: string;
  kind: UnitKind;
  memberIds: PlayerId[];
  /** max(member.waitSince): a stack queues at its latest member's turn. */
  waitSince: number;
  /** Every member present, ready and fits the court tag. */
  eligible: boolean;
  /** Pairs that must stay on one team (the pair itself, or a pair inside a group). */
  lockedPairs: [PlayerId, PlayerId][];
}

export interface History {
  /** Times two players were on the same team this session. */
  partners: Map<PairKey, number>;
  /** Times two players were on opposite teams this session. */
  opponents: Map<PairKey, number>;
  /**
   * Each player's partner in their most recent game. When a court's four
   * players allow it, the engine never re-pairs someone with this partner.
   * Optional so hand-built histories stay valid; buildHistory fills it.
   */
  lastPartner?: Map<PlayerId, PlayerId>;
}

export interface PastMatch {
  teamA: [PlayerId, PlayerId];
  teamB: [PlayerId, PlayerId];
}

export interface Weights {
  wait: number;
  balance: number;
  spread: number;
  partner: number;
  opponent: number;
  sitout: number;
  /** Penalty per game played above the pool's fewest eligible player (evens out games played). */
  games: number;
}

export type Preset = 'fair' | 'balanced' | 'social' | 'custom';

export interface EngineInput {
  /** Players present and not on a court (ready or on break). */
  candidates: Candidate[];
  /** Active stacks. Omit to derive them from Candidate.pairId / groupId. */
  stacks?: Stack[];
  history?: History;
  /** Defaults to 'fair'. */
  preset?: Preset;
  /** Overrides on top of the preset (required in full for 'custom'). */
  weights?: Partial<Weights>;
  /** Epoch ms used to compute waits. */
  now: number;
  /** Tag of the court being filled (null/undefined = untagged court). */
  courtTag?: string | null;
  /**
   * Players in anchor + window. Default: max(12, 2 × eligible players ÷ free
   * courts), +4 when balance + spread > wait, capped at 20 (see presets.ts).
   */
  windowSize?: number;
  /** Courts free right now, including this one (default 1). Sizes the window. */
  freeCourts?: number;
  /**
   * Hard rule (default true): a window player who was passed over last fill
   * (sitOutsInARow ≥ 1) is never passed over again (see MatchPick.passedOverIds)
   * whenever a legal court allows it.
   */
  strictSitOuts?: boolean;
  /**
   * Waits this close together (ms) count as equal in the wait term, so
   * variety and balance decide among e.g. a foursome that came off one court.
   * The anchor (strict queue order) is unaffected. Default 60 000.
   */
  waitToleranceMs?: number;
}

export interface ScoreBreakdown {
  waitNorm: number;
  teamGap: number;
  spread: number;
  repeatPartners: number;
  repeatOpponents: number;
  sitOuts: number;
  extraGames: number;
}

export interface MatchPick {
  teamA: [PlayerId, PlayerId];
  teamB: [PlayerId, PlayerId];
  /** Units used, anchor first. */
  unitIds: string[];
  score: number;
  explanation: string;
  /** The anchor unit (longest-waiting eligible unit). */
  anchorUnitId: string;
  breakdown: ScoreBreakdown;
  /**
   * Window players that were NOT picked although someone who waited less and
   * has played at least as many games was (i.e. genuinely passed over). The
   * caller increments their sitOutsInARow and resets it to 0 for the picked
   * players and for everyone else who was not passed over this fill.
   */
  passedOverIds: PlayerId[];
  /** Players considered (anchor + window). */
  windowPlayers: number;
  /** Team splits scored (bounded: < 3k at the 20-player window cap). */
  optionsEvaluated: number;
}
