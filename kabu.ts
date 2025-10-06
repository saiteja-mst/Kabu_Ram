/**
 * Kabu Card Game Engine
 *
 * A multiplayer card game implementation with pure, immutable game logic.
 * This module provides a complete game engine with deterministic RNG,
 * strong typing, and comprehensive validation.
 *
 * @module kabu
 * @version 1.0.0
 */

// ============================================================================
// TYPES
// ============================================================================

/** Card suits */
export type Suit = '♣' | '♠' | '♥' | '♦';

/** Card ranks */
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';

/** A playing card with unique ID */
export interface Card {
  id: string;
  suit: Suit;
  rank: Rank;
}

/** Player identifier */
export type PlayerId = string;

/** Hand index for card positions */
export type HandIndex = 0 | 1 | 2 | 3;

/** A player's hand of 4 cards (null = empty slot) */
export type Hand = [Card | null, Card | null, Card | null, Card | null];

/** Knowledge about a specific card slot */
export interface KnowledgeCell {
  seen: boolean;
  lastKnown?: { suit: Suit; rank: Rank };
}

/** Knowledge array for all 4 hand positions */
export type Knowledge = [KnowledgeCell, KnowledgeCell, KnowledgeCell, KnowledgeCell];

/** Player state including hand, knowledge, and score */
export interface PlayerState {
  id: PlayerId;
  name: string;
  hand: Hand;
  knowledge: Knowledge;
  spy: Record<PlayerId, Knowledge>;
  totalScore: number;
}

/** Current phase of a round */
export type RoundPhase = 'Dealing' | 'InTurn' | 'KabuCalled' | 'Reveal' | 'Scored';

/** Source of drawn card */
export type DrawSource = 'Deck' | 'Discard';

/** Kabu call state */
export interface KabuState {
  calledBy?: PlayerId;
  pendingFinalTurns: number;
  active: boolean;
}

/** Game configuration */
export interface GameConfig {
  playerOrder: PlayerId[];
  initialPeekIndices?: Record<PlayerId, number[]>;
  seed?: string | number;
}

/** Current round state */
export interface RoundState {
  phase: RoundPhase;
  currentPlayer: PlayerId;
  currentPlayerIndex: number;
  deck: Card[];
  discard: Card[];
  kabu: KabuState;
  drawBuffer?: { source: DrawSource; card: Card };
}

/** Complete game state */
export interface GameState {
  cfg: GameConfig;
  players: Record<PlayerId, PlayerState>;
  round: RoundState;
  history: Action[];
  isGameOver: boolean;
  winners: PlayerId[];
}

/** Game actions (discriminated union) */
export type Action =
  | { type: 'START_ROUND' }
  | { type: 'DRAW'; source: DrawSource; playerId: PlayerId }
  | { type: 'KEEP_AND_SWAP'; playerId: PlayerId; targetIndex: HandIndex }
  | { type: 'USE_POWER_PEEK'; playerId: PlayerId; targetIndex: HandIndex }
  | { type: 'USE_POWER_SPY'; playerId: PlayerId; targetPlayer: PlayerId; targetIndex: HandIndex }
  | { type: 'USE_POWER_SWAP'; playerId: PlayerId; targetPlayer: PlayerId; myIndex: HandIndex; theirIndex: HandIndex }
  | { type: 'CALL_KABU'; playerId: PlayerId }
  | { type: 'END_TURN'; playerId: PlayerId }
  | { type: 'REVEAL_AND_SCORE' };

/** Public view (hidden cards redacted) */
export interface PublicState {
  players: Array<{
    id: PlayerId;
    name: string;
    handCount: number;
    totalScore: number;
  }>;
  currentPlayer: PlayerId;
  phase: RoundPhase;
  deckCount: number;
  discardTop?: Card;
  kabu: KabuState;
  isGameOver: boolean;
  winners: PlayerId[];
}

/** Player-scoped view (includes their knowledge) */
export interface PlayerView extends PublicState {
  myHand: Array<Card | null>;
  myKnowledge: Knowledge;
  mySpy: Record<PlayerId, Knowledge>;
}

/** Error codes */
export type ErrorCode =
  | 'ERR_NOT_YOUR_TURN'
  | 'ERR_PHASE'
  | 'ERR_EMPTY_DISCARD'
  | 'ERR_NO_DRAW_BUFFER'
  | 'ERR_POWERS_NOT_ALLOWED'
  | 'ERR_INVALID_INDEX'
  | 'ERR_INVALID_TARGET'
  | 'ERR_ALREADY_CALLED_KABU'
  | 'ERR_CANNOT_CALL_KABU_NOW'
  | 'ERR_INVALID_PLAYER'
  | 'ERR_INVALID_CONFIG'
  | 'ERR_INVALID_POWER';

/** Game error with code */
export class GameError extends Error {
  constructor(public code: ErrorCode, message: string) {
    super(message);
    this.name = 'GameError';
  }
}

// ============================================================================
// DETERMINISTIC RNG
// ============================================================================

/** Random number generator interface */
export interface RNG {
  next(): number;
  shuffle<T>(array: T[]): T[];
}

/**
 * Creates a deterministic RNG from a seed, or crypto-based RNG if no seed
 * @param seed Optional seed for deterministic randomness
 * @returns RNG instance
 */
export function createRNG(seed?: string | number): RNG {
  if (seed === undefined) {
    // Use crypto for non-deterministic randomness
    return {
      next(): number {
        const buffer = new Uint32Array(1);
        crypto.getRandomValues(buffer);
        return buffer[0] / 0xFFFFFFFF;
      },
      shuffle<T>(array: T[]): T[] {
        const result = [...array];
        for (let i = result.length - 1; i > 0; i--) {
          const j = Math.floor(this.next() * (i + 1));
          [result[i], result[j]] = [result[j], result[i]];
        }
        return result;
      }
    };
  }

  // Simple LCG (Linear Congruential Generator) for deterministic randomness
  let state = typeof seed === 'number' ? seed : hashString(seed);
  state = (state ^ 0xdeadbeef) >>> 0;

  return {
    next(): number {
      state = (state * 1664525 + 1013904223) >>> 0;
      return (state >>> 0) / 0xFFFFFFFF;
    },
    shuffle<T>(array: T[]): T[] {
      const result = [...array];
      for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(this.next() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
      }
      return result;
    }
  };
}

/** Hash a string to a number for seeding */
function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

// ============================================================================
// DECK UTILITIES
// ============================================================================

const SUITS: Suit[] = ['♣', '♠', '♥', '♦'];
const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

/**
 * Creates a standard 52-card deck
 * @returns Array of cards with unique IDs
 */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        id: `${suit}${rank}`,
        suit,
        rank
      });
    }
  }
  return deck;
}

/**
 * Computes the point value of a single card
 * @param card The card to evaluate
 * @returns Point value (A=1, 2-10=face, J/Q=10, Red K=0, Black K=13)
 */
export function getCardValue(card: Card): number {
  if (card.rank === 'A') return 1;
  if (card.rank === 'K') {
    return (card.suit === '♥' || card.suit === '♦') ? 0 : 13;
  }
  if (card.rank === 'J' || card.rank === 'Q') return 10;
  return parseInt(card.rank, 10);
}

/**
 * Computes the total value of a hand
 * @param hand Array of 4 cards (nulls are treated as 0)
 * @returns Total point value
 */
export function computeHandValue(hand: Hand): number {
  return hand.reduce((sum, card) => sum + (card ? getCardValue(card) : 0), 0);
}

/**
 * Checks if a card rank can be used for a power
 * @param rank Card rank
 * @returns Power type or null
 */
function getPowerType(rank: Rank): 'peek' | 'spy' | 'swap' | null {
  if (rank === '7' || rank === '8') return 'peek';
  if (rank === '9' || rank === '10') return 'spy';
  if (rank === 'J' || rank === 'Q') return 'swap';
  return null;
}

// ============================================================================
// STATE INITIALIZATION
// ============================================================================

/**
 * Creates initial empty knowledge array
 */
function createEmptyKnowledge(): Knowledge {
  return [
    { seen: false },
    { seen: false },
    { seen: false },
    { seen: false }
  ];
}

/**
 * Creates a new game state
 * @param config Game configuration
 * @param players Array of player info
 * @returns Initial game state
 */
export function createGame(
  config: GameConfig,
  players: Array<{ id: PlayerId; name: string }>
): GameState {
  // Validation
  if (players.length < 2 || players.length > 6) {
    throw new GameError('ERR_INVALID_CONFIG', 'Game requires 2-6 players');
  }

  if (config.playerOrder.length !== players.length) {
    throw new GameError('ERR_INVALID_CONFIG', 'Player order must match player count');
  }

  const playerStates: Record<PlayerId, PlayerState> = {};
  for (const player of players) {
    playerStates[player.id] = {
      id: player.id,
      name: player.name,
      hand: [null, null, null, null],
      knowledge: createEmptyKnowledge(),
      spy: {},
      totalScore: 0
    };
  }

  const state: GameState = {
    cfg: config,
    players: playerStates,
    round: {
      phase: 'Dealing',
      currentPlayer: config.playerOrder[0],
      currentPlayerIndex: 0,
      deck: [],
      discard: [],
      kabu: {
        active: false,
        pendingFinalTurns: 0
      }
    },
    history: [],
    isGameOver: false,
    winners: []
  };

  return state;
}

// ============================================================================
// CORE GAME LOGIC (PURE REDUCERS)
// ============================================================================

/**
 * Starts a new round
 * @param state Current game state
 * @returns Updated game state
 */
export function startRound(state: GameState): GameState {
  const rng = createRNG(state.cfg.seed);
  const deck = rng.shuffle(createDeck());

  // Deal 4 cards to each player
  const newPlayers = { ...state.players };
  const playerOrder = state.cfg.playerOrder;

  for (let handIndex = 0; handIndex < 4; handIndex++) {
    for (const playerId of playerOrder) {
      const card = deck.pop()!;
      newPlayers[playerId] = {
        ...newPlayers[playerId],
        hand: [...newPlayers[playerId].hand] as Hand,
        knowledge: createEmptyKnowledge(),
        spy: {}
      };
      newPlayers[playerId].hand[handIndex] = card;
    }
  }

  // Set initial peeks
  for (const playerId of playerOrder) {
    const peekIndices = state.cfg.initialPeekIndices?.[playerId] ?? [0, 3];
    const knowledge = [...newPlayers[playerId].knowledge] as Knowledge;

    for (const idx of peekIndices) {
      if (idx >= 0 && idx < 4) {
        const card = newPlayers[playerId].hand[idx];
        knowledge[idx] = {
          seen: true,
          lastKnown: card ? { suit: card.suit, rank: card.rank } : undefined
        };
      }
    }

    newPlayers[playerId] = {
      ...newPlayers[playerId],
      knowledge
    };
  }

  // Place top card on discard
  const discardTop = deck.pop()!;

  const newState: GameState = {
    ...state,
    players: newPlayers,
    round: {
      phase: 'InTurn',
      currentPlayer: playerOrder[0],
      currentPlayerIndex: 0,
      deck,
      discard: [discardTop],
      kabu: {
        active: false,
        pendingFinalTurns: 0
      },
      drawBuffer: undefined
    },
    history: [...state.history, { type: 'START_ROUND' }]
  };

  return newState;
}

/**
 * Validates if it's the player's turn
 */
function validatePlayerTurn(state: GameState, playerId: PlayerId): void {
  if (state.round.currentPlayer !== playerId) {
    throw new GameError('ERR_NOT_YOUR_TURN', `It is not ${playerId}'s turn`);
  }
}

/**
 * Validates the game phase
 */
function validatePhase(state: GameState, allowedPhases: RoundPhase[]): void {
  if (!allowedPhases.includes(state.round.phase)) {
    throw new GameError('ERR_PHASE', `Invalid phase: ${state.round.phase}`);
  }
}

/**
 * Draws a card from the deck
 * @param state Current game state
 * @param playerId Player drawing
 * @returns Updated game state
 */
export function drawFromDeck(state: GameState, playerId: PlayerId): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn', 'KabuCalled']);

  if (state.round.drawBuffer) {
    throw new GameError('ERR_PHASE', 'Already drawn a card this turn');
  }

  if (state.round.deck.length === 0) {
    throw new GameError('ERR_EMPTY_DISCARD', 'Deck is empty');
  }

  const newDeck = [...state.round.deck];
  const card = newDeck.pop()!;

  const newState: GameState = {
    ...state,
    round: {
      ...state.round,
      deck: newDeck,
      drawBuffer: { source: 'Deck', card }
    },
    history: [...state.history, { type: 'DRAW', source: 'Deck', playerId }]
  };

  return newState;
}

/**
 * Draws a card from the discard pile
 * @param state Current game state
 * @param playerId Player drawing
 * @returns Updated game state
 */
export function drawFromDiscard(state: GameState, playerId: PlayerId): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn', 'KabuCalled']);

  if (state.round.drawBuffer) {
    throw new GameError('ERR_PHASE', 'Already drawn a card this turn');
  }

  if (state.round.discard.length === 0) {
    throw new GameError('ERR_EMPTY_DISCARD', 'Discard pile is empty');
  }

  const newDiscard = [...state.round.discard];
  const card = newDiscard.pop()!;

  const newState: GameState = {
    ...state,
    round: {
      ...state.round,
      discard: newDiscard,
      drawBuffer: { source: 'Discard', card }
    },
    history: [...state.history, { type: 'DRAW', source: 'Discard', playerId }]
  };

  return newState;
}

/**
 * Keeps the drawn card and swaps it with a hand card
 * @param state Current game state
 * @param playerId Player acting
 * @param targetIndex Index in hand to replace
 * @returns Updated game state
 */
export function keepAndSwap(
  state: GameState,
  playerId: PlayerId,
  targetIndex: HandIndex
): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn', 'KabuCalled']);

  if (!state.round.drawBuffer) {
    throw new GameError('ERR_NO_DRAW_BUFFER', 'No card drawn to swap');
  }

  const { card } = state.round.drawBuffer;
  const player = state.players[playerId];
  const oldCard = player.hand[targetIndex];

  const newHand = [...player.hand] as Hand;
  newHand[targetIndex] = card;

  const newKnowledge = [...player.knowledge] as Knowledge;
  newKnowledge[targetIndex] = {
    seen: true,
    lastKnown: { suit: card.suit, rank: card.rank }
  };

  const newDiscard = [...state.round.discard];
  if (oldCard) {
    newDiscard.push(oldCard);
  }

  const newPlayers = {
    ...state.players,
    [playerId]: {
      ...player,
      hand: newHand,
      knowledge: newKnowledge
    }
  };

  const newState: GameState = {
    ...state,
    players: newPlayers,
    round: {
      ...state.round,
      discard: newDiscard,
      drawBuffer: undefined
    },
    history: [...state.history, { type: 'KEEP_AND_SWAP', playerId, targetIndex }]
  };

  return newState;
}

/**
 * Uses peek power (7 or 8) - look at own card
 * @param state Current game state
 * @param playerId Player acting
 * @param targetIndex Card to peek at
 * @returns Updated game state
 */
export function usePowerPeek(
  state: GameState,
  playerId: PlayerId,
  targetIndex: HandIndex
): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn', 'KabuCalled']);

  if (!state.round.drawBuffer) {
    throw new GameError('ERR_NO_DRAW_BUFFER', 'No card drawn');
  }

  const { source, card } = state.round.drawBuffer;

  if (source !== 'Deck') {
    throw new GameError('ERR_POWERS_NOT_ALLOWED', 'Powers only work with deck draws');
  }

  const powerType = getPowerType(card.rank);
  if (powerType !== 'peek') {
    throw new GameError('ERR_INVALID_POWER', `Card ${card.rank} cannot be used for peek`);
  }

  const player = state.players[playerId];
  const targetCard = player.hand[targetIndex];

  if (!targetCard) {
    throw new GameError('ERR_INVALID_INDEX', `No card at index ${targetIndex}`);
  }

  const newKnowledge = [...player.knowledge] as Knowledge;
  newKnowledge[targetIndex] = {
    seen: true,
    lastKnown: { suit: targetCard.suit, rank: targetCard.rank }
  };

  const newDiscard = [...state.round.discard, card];

  const newPlayers = {
    ...state.players,
    [playerId]: {
      ...player,
      knowledge: newKnowledge
    }
  };

  const newState: GameState = {
    ...state,
    players: newPlayers,
    round: {
      ...state.round,
      discard: newDiscard,
      drawBuffer: undefined
    },
    history: [...state.history, { type: 'USE_POWER_PEEK', playerId, targetIndex }]
  };

  return newState;
}

/**
 * Uses spy power (9 or 10) - look at opponent's card
 * @param state Current game state
 * @param playerId Player acting
 * @param targetPlayer Opponent to spy on
 * @param targetIndex Card to spy on
 * @returns Updated game state
 */
export function usePowerSpy(
  state: GameState,
  playerId: PlayerId,
  targetPlayer: PlayerId,
  targetIndex: HandIndex
): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn', 'KabuCalled']);

  if (!state.round.drawBuffer) {
    throw new GameError('ERR_NO_DRAW_BUFFER', 'No card drawn');
  }

  const { source, card } = state.round.drawBuffer;

  if (source !== 'Deck') {
    throw new GameError('ERR_POWERS_NOT_ALLOWED', 'Powers only work with deck draws');
  }

  const powerType = getPowerType(card.rank);
  if (powerType !== 'spy') {
    throw new GameError('ERR_INVALID_POWER', `Card ${card.rank} cannot be used for spy`);
  }

  if (targetPlayer === playerId) {
    throw new GameError('ERR_INVALID_TARGET', 'Cannot spy on yourself');
  }

  if (!state.players[targetPlayer]) {
    throw new GameError('ERR_INVALID_PLAYER', `Player ${targetPlayer} not found`);
  }

  const opponent = state.players[targetPlayer];
  const targetCard = opponent.hand[targetIndex];

  if (!targetCard) {
    throw new GameError('ERR_INVALID_INDEX', `No card at index ${targetIndex}`);
  }

  const player = state.players[playerId];
  const newSpy = { ...player.spy };

  if (!newSpy[targetPlayer]) {
    newSpy[targetPlayer] = createEmptyKnowledge();
  }

  const spyKnowledge = [...newSpy[targetPlayer]] as Knowledge;
  spyKnowledge[targetIndex] = {
    seen: true,
    lastKnown: { suit: targetCard.suit, rank: targetCard.rank }
  };
  newSpy[targetPlayer] = spyKnowledge;

  const newDiscard = [...state.round.discard, card];

  const newPlayers = {
    ...state.players,
    [playerId]: {
      ...player,
      spy: newSpy
    }
  };

  const newState: GameState = {
    ...state,
    players: newPlayers,
    round: {
      ...state.round,
      discard: newDiscard,
      drawBuffer: undefined
    },
    history: [...state.history, { type: 'USE_POWER_SPY', playerId, targetPlayer, targetIndex }]
  };

  return newState;
}

/**
 * Uses swap power (J or Q) - blindly swap cards
 * @param state Current game state
 * @param playerId Player acting
 * @param targetPlayer Opponent to swap with
 * @param myIndex Player's card index
 * @param theirIndex Opponent's card index
 * @returns Updated game state
 */
export function usePowerSwap(
  state: GameState,
  playerId: PlayerId,
  targetPlayer: PlayerId,
  myIndex: HandIndex,
  theirIndex: HandIndex
): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn', 'KabuCalled']);

  if (!state.round.drawBuffer) {
    throw new GameError('ERR_NO_DRAW_BUFFER', 'No card drawn');
  }

  const { source, card } = state.round.drawBuffer;

  if (source !== 'Deck') {
    throw new GameError('ERR_POWERS_NOT_ALLOWED', 'Powers only work with deck draws');
  }

  const powerType = getPowerType(card.rank);
  if (powerType !== 'swap') {
    throw new GameError('ERR_INVALID_POWER', `Card ${card.rank} cannot be used for swap`);
  }

  if (targetPlayer === playerId) {
    throw new GameError('ERR_INVALID_TARGET', 'Cannot swap with yourself');
  }

  if (!state.players[targetPlayer]) {
    throw new GameError('ERR_INVALID_PLAYER', `Player ${targetPlayer} not found`);
  }

  const player = state.players[playerId];
  const opponent = state.players[targetPlayer];

  const myCard = player.hand[myIndex];
  const theirCard = opponent.hand[theirIndex];

  if (!myCard || !theirCard) {
    throw new GameError('ERR_INVALID_INDEX', 'Cannot swap null cards');
  }

  // Swap cards
  const newPlayerHand = [...player.hand] as Hand;
  const newOpponentHand = [...opponent.hand] as Hand;

  newPlayerHand[myIndex] = theirCard;
  newOpponentHand[theirIndex] = myCard;

  // Clear knowledge for swapped slots (no longer valid)
  const newPlayerKnowledge = [...player.knowledge] as Knowledge;
  newPlayerKnowledge[myIndex] = { seen: false };

  const newOpponentKnowledge = [...opponent.knowledge] as Knowledge;
  newOpponentKnowledge[theirIndex] = { seen: false };

  const newDiscard = [...state.round.discard, card];

  const newPlayers = {
    ...state.players,
    [playerId]: {
      ...player,
      hand: newPlayerHand,
      knowledge: newPlayerKnowledge
    },
    [targetPlayer]: {
      ...opponent,
      hand: newOpponentHand,
      knowledge: newOpponentKnowledge
    }
  };

  const newState: GameState = {
    ...state,
    players: newPlayers,
    round: {
      ...state.round,
      discard: newDiscard,
      drawBuffer: undefined
    },
    history: [...state.history, {
      type: 'USE_POWER_SWAP',
      playerId,
      targetPlayer,
      myIndex,
      theirIndex
    }]
  };

  return newState;
}

/**
 * Calls Kabu - triggers final round
 * @param state Current game state
 * @param playerId Player calling Kabu
 * @returns Updated game state
 */
export function callKabu(state: GameState, playerId: PlayerId): GameState {
  validatePlayerTurn(state, playerId);
  validatePhase(state, ['InTurn']);

  if (state.round.drawBuffer) {
    throw new GameError('ERR_CANNOT_CALL_KABU_NOW', 'Cannot call Kabu after drawing');
  }

  if (state.round.kabu.active) {
    throw new GameError('ERR_ALREADY_CALLED_KABU', 'Kabu has already been called');
  }

  const playerCount = state.cfg.playerOrder.length;

  const newState: GameState = {
    ...state,
    round: {
      ...state.round,
      phase: 'KabuCalled',
      kabu: {
        active: true,
        calledBy: playerId,
        pendingFinalTurns: playerCount - 1
      }
    },
    history: [...state.history, { type: 'CALL_KABU', playerId }]
  };

  // Advance to next player
  return advancePlayer(newState);
}

/**
 * Advances to the next player
 */
function advancePlayer(state: GameState): GameState {
  const nextIndex = (state.round.currentPlayerIndex + 1) % state.cfg.playerOrder.length;
  const nextPlayer = state.cfg.playerOrder[nextIndex];

  return {
    ...state,
    round: {
      ...state.round,
      currentPlayer: nextPlayer,
      currentPlayerIndex: nextIndex
    }
  };
}

/**
 * Ends the current player's turn
 * @param state Current game state
 * @param playerId Player ending turn
 * @returns Updated game state
 */
export function endTurn(state: GameState, playerId: PlayerId): GameState {
  validatePlayerTurn(state, playerId);

  if (state.round.drawBuffer) {
    throw new GameError('ERR_PHASE', 'Must complete draw action before ending turn');
  }

  let newState = { ...state };

  // Check if Kabu was called
  if (state.round.kabu.active && state.round.kabu.pendingFinalTurns > 0) {
    const newPending = state.round.kabu.pendingFinalTurns - 1;

    newState = {
      ...newState,
      round: {
        ...newState.round,
        kabu: {
          ...newState.round.kabu,
          pendingFinalTurns: newPending
        }
      }
    };

    if (newPending === 0) {
      // All final turns complete - move to reveal
      newState = {
        ...newState,
        round: {
          ...newState.round,
          phase: 'Reveal'
        },
        history: [...newState.history, { type: 'END_TURN', playerId }]
      };
      return newState;
    }
  }

  // Advance to next player
  newState = advancePlayer(newState);
  newState = {
    ...newState,
    history: [...newState.history, { type: 'END_TURN', playerId }]
  };

  return newState;
}

/**
 * Reveals all hands and scores the round
 * @param state Current game state
 * @returns Updated game state
 */
export function revealAndScore(state: GameState): GameState {
  validatePhase(state, ['Reveal']);

  const playerScores: Record<PlayerId, number> = {};

  // Calculate hand values
  for (const playerId of state.cfg.playerOrder) {
    const player = state.players[playerId];
    playerScores[playerId] = computeHandValue(player.hand);
  }

  // Find lowest score
  const lowestScore = Math.min(...Object.values(playerScores));

  // Apply Kabu scoring
  let finalScores = { ...playerScores };

  if (state.round.kabu.active && state.round.kabu.calledBy) {
    const callerId = state.round.kabu.calledBy;
    const callerScore = playerScores[callerId];

    if (callerScore <= lowestScore) {
      finalScores[callerId] = 0; // Kabu success!
    } else {
      finalScores[callerId] = callerScore + 10; // Kabu penalty
    }
  }

  // Update total scores
  const newPlayers = { ...state.players };
  for (const playerId of state.cfg.playerOrder) {
    newPlayers[playerId] = {
      ...newPlayers[playerId],
      totalScore: newPlayers[playerId].totalScore + finalScores[playerId]
    };
  }

  // Check for game over
  const anyOver100 = Object.values(newPlayers).some(p => p.totalScore > 100);
  let winners: PlayerId[] = [];
  let isGameOver = false;

  if (anyOver100) {
    isGameOver = true;
    const minTotal = Math.min(...Object.values(newPlayers).map(p => p.totalScore));
    winners = Object.values(newPlayers)
      .filter(p => p.totalScore === minTotal)
      .map(p => p.id);
  }

  const newState: GameState = {
    ...state,
    players: newPlayers,
    round: {
      ...state.round,
      phase: 'Scored'
    },
    history: [...state.history, { type: 'REVEAL_AND_SCORE' }],
    isGameOver,
    winners
  };

  return newState;
}

// ============================================================================
// SELECTORS & VIEWS
// ============================================================================

/**
 * Gets public view of game state (no hidden cards)
 * @param state Game state
 * @returns Public view
 */
export function getPublicState(state: GameState): PublicState {
  return {
    players: state.cfg.playerOrder.map(id => ({
      id,
      name: state.players[id].name,
      handCount: state.players[id].hand.filter(c => c !== null).length,
      totalScore: state.players[id].totalScore
    })),
    currentPlayer: state.round.currentPlayer,
    phase: state.round.phase,
    deckCount: state.round.deck.length,
    discardTop: state.round.discard[state.round.discard.length - 1],
    kabu: state.round.kabu,
    isGameOver: state.isGameOver,
    winners: state.winners
  };
}

/**
 * Gets player-scoped view including their knowledge
 * @param state Game state
 * @param playerId Player ID
 * @returns Player view
 */
export function getPlayerView(state: GameState, playerId: PlayerId): PlayerView {
  const publicState = getPublicState(state);
  const player = state.players[playerId];

  return {
    ...publicState,
    myHand: [...player.hand],
    myKnowledge: [...player.knowledge] as Knowledge,
    mySpy: { ...player.spy }
  };
}

/**
 * Checks if game is over
 * @param state Game state
 * @returns True if game ended
 */
export function isGameOver(state: GameState): boolean {
  return state.isGameOver;
}

/**
 * Gets the winner(s) if game is over
 * @param state Game state
 * @returns Array of winner IDs
 */
export function getWinners(state: GameState): PlayerId[] {
  return state.winners;
}

/**
 * Gets legal actions for a player
 * @param state Game state
 * @param playerId Player ID
 * @returns Array of legal action types
 */
export function getLegalActions(state: GameState, playerId: PlayerId): Action['type'][] {
  const actions: Action['type'][] = [];

  // Not your turn
  if (state.round.currentPlayer !== playerId) {
    return actions;
  }

  const phase = state.round.phase;

  if (phase === 'Scored') {
    return ['START_ROUND'];
  }

  if (phase === 'Reveal') {
    return ['REVEAL_AND_SCORE'];
  }

  if (phase === 'InTurn' || phase === 'KabuCalled') {
    if (!state.round.drawBuffer) {
      // Can draw or call Kabu
      if (phase === 'InTurn' && !state.round.kabu.active) {
        actions.push('CALL_KABU');
      }
      actions.push('DRAW');
    } else {
      // Must handle drawn card
      actions.push('KEEP_AND_SWAP');

      // Check if powers available
      const { source, card } = state.round.drawBuffer;
      if (source === 'Deck') {
        const power = getPowerType(card.rank);
        if (power === 'peek') actions.push('USE_POWER_PEEK');
        if (power === 'spy') actions.push('USE_POWER_SPY');
        if (power === 'swap') actions.push('USE_POWER_SWAP');
      }
    }
  }

  return actions;
}

// ============================================================================
// SERIALIZATION
// ============================================================================

/**
 * Serializes game state to JSON
 * @param state Game state
 * @returns JSON string
 */
export function serialize(state: GameState): string {
  return JSON.stringify(state);
}

/**
 * Deserializes game state from JSON
 * @param json JSON string
 * @returns Game state
 */
export function deserialize(json: string): GameState {
  return JSON.parse(json) as GameState;
}

// ============================================================================
// TEST HARNESS
// ============================================================================

/**
 * Test scenario for deterministic game play
 */
export interface TestScenario {
  seed: string;
  players: Array<{ id: string; name: string }>;
  actions: Array<{
    playerId: string;
    action: Action['type'];
    params?: Record<string, any>;
  }>;
}

/**
 * Runs a test scenario and returns the final state
 * @param scenario Test scenario
 * @returns Final game state
 */
export function runTestScenario(scenario: TestScenario): GameState {
  const config: GameConfig = {
    playerOrder: scenario.players.map(p => p.id),
    seed: scenario.seed
  };

  let state = createGame(config, scenario.players);
  state = startRound(state);

  for (const step of scenario.actions) {
    const { playerId, action, params } = step;

    try {
      switch (action) {
        case 'DRAW':
          state = params?.source === 'Discard'
            ? drawFromDiscard(state, playerId)
            : drawFromDeck(state, playerId);
          break;
        case 'KEEP_AND_SWAP':
          state = keepAndSwap(state, playerId, params?.targetIndex ?? 0);
          break;
        case 'USE_POWER_PEEK':
          state = usePowerPeek(state, playerId, params?.targetIndex ?? 0);
          break;
        case 'USE_POWER_SPY':
          state = usePowerSpy(
            state,
            playerId,
            params?.targetPlayer,
            params?.targetIndex ?? 0
          );
          break;
        case 'USE_POWER_SWAP':
          state = usePowerSwap(
            state,
            playerId,
            params?.targetPlayer,
            params?.myIndex ?? 0,
            params?.theirIndex ?? 0
          );
          break;
        case 'CALL_KABU':
          state = callKabu(state, playerId);
          break;
        case 'END_TURN':
          state = endTurn(state, playerId);
          break;
        case 'REVEAL_AND_SCORE':
          state = revealAndScore(state);
          break;
        case 'START_ROUND':
          state = startRound(state);
          break;
      }
    } catch (error) {
      console.error(`Error executing action ${action}:`, error);
      throw error;
    }
  }

  return state;
}

/**
 * Basic test suite
 */
export function runBasicTests(): void {
  console.log('Running Kabu Engine Tests...\n');

  // Test 1: Game creation
  console.log('Test 1: Game Creation');
  const config: GameConfig = {
    playerOrder: ['p1', 'p2'],
    seed: 'test123'
  };
  let state = createGame(config, [
    { id: 'p1', name: 'Alice' },
    { id: 'p2', name: 'Bob' }
  ]);
  console.log('✓ Game created with 2 players');

  // Test 2: Round start
  console.log('\nTest 2: Start Round');
  state = startRound(state);
  console.log(`✓ Round started, phase: ${state.round.phase}`);
  console.log(`✓ Current player: ${state.round.currentPlayer}`);
  console.log(`✓ Deck size: ${state.round.deck.length}`);

  // Test 3: Draw and swap
  console.log('\nTest 3: Draw and Swap');
  state = drawFromDeck(state, 'p1');
  console.log(`✓ Drew from deck: ${state.round.drawBuffer?.card.rank}${state.round.drawBuffer?.card.suit}`);
  state = keepAndSwap(state, 'p1', 0);
  console.log('✓ Swapped card into hand');

  // Test 4: End turn
  console.log('\nTest 4: End Turn');
  state = endTurn(state, 'p1');
  console.log(`✓ Turn ended, current player: ${state.round.currentPlayer}`);

  // Test 5: Public view
  console.log('\nTest 5: Public View');
  const publicView = getPublicState(state);
  console.log(`✓ Public view contains ${publicView.players.length} players`);
  console.log(`✓ Deck count: ${publicView.deckCount}`);

  console.log('\n✓ All basic tests passed!');
}
