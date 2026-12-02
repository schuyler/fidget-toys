// @ts-check
// Turn lockstep for turn-based games. Every device runs the whole game from
// the host's seed; seats exchange only their moves, plus a state hash so a
// desync shows up at the move where it happened. Two shapes:
//
// - Alternating turns (Outleap): whoever's turn it is sends each
//   action as they make it, numbered, with the hash of the state after it.
//   The other device applies them in order (at its own pace, for
//   animation) and compares hashes.
// - Simultaneous orders (Star Troopers): each seat sends its orders for
//   turn t once, when it commits; when every seat's are in, every device
//   resolves the turn, then they swap hashes.
//
// Dice and secrecy are on the honour system: the RNG is the game's own,
// seeded by the host, and committed orders sit unseen on the other device
// until the turn resolves. A player who opens devtools can see both. The
// commit-reveal dice in dice.js would close that; nothing uses them yet.
//
// Nothing here touches the DOM or a clock; the turn clock takes `now` from
// the caller. Messages are plain objects for session.send().

/**
 * @template A
 * @typedef {{ k: 'a', n: number, a: A, h: number }} ActionMessage
 */

/**
 * Alternating turns. The local side calls `sent(action, hash)` after applying
 * each of its own actions; incoming messages go to `receive`, and the game
 * takes them with `next()` when it's ready to show the next one, applies it,
 * and reports the resulting hash with `check`.
 * @template A
 * @param {(msg: ActionMessage<A>) => void} send
 */
export function createAlternating(send) {
  let out = 0; // actions sent
  let inn = 0; // actions received
  /** @type {ActionMessage<A>[]} */
  const queue = [];
  let desyncAt = -1;

  return {
    /** Tell the other device about an action this device just applied. @param {A} a @param {number} hash */
    sent(a, hash) { send({ k: 'a', n: ++out, a, h: hash >>> 0 }); },
    /**
     * An incoming message. False if it isn't the next action in order
     * (a protocol error: the transport is in order and loses nothing).
     * @param {any} msg
     */
    receive(msg) {
      if (!msg || msg.k !== 'a') return true;
      if (msg.n !== inn + 1) { if (desyncAt < 0) desyncAt = inn + 1; return false; }
      inn = msg.n;
      queue.push(msg);
      return true;
    },
    /** How many received actions are waiting to be applied. */
    get waiting() { return queue.length; },
    /** The next received action, or null. Apply it, then call check(). */
    next() { return queue.shift() ?? null; },
    /**
     * Compare the hash after applying a received action with the sender's.
     * @param {ActionMessage<A>} msg @param {number} hash @returns {boolean} true if they agree
     */
    check(msg, hash) {
      if ((hash >>> 0) === msg.h) return true;
      if (desyncAt < 0) desyncAt = msg.n;
      return false;
    },
    /** The first action at which the devices disagreed, or -1. */
    get desyncAt() { return desyncAt; },
  };
}

/**
 * @template O
 * @typedef {{ k: 'o', t: number, o: O } | { k: 'h', t: number, h: number }} SimMessage
 */

/**
 * Simultaneous orders, numbered by turn (any increasing integer the game
 * likes: Star Troopers counts resolved stages).
 * @template O
 * @param {number} seats @param {number} local @param {(msg: SimMessage<O>) => void} send
 */
export function createSimultaneous(seats, local, send) {
  /** Orders by turn, then seat. @type {Map<number, (O | undefined)[]>} */
  const orders = new Map();
  /** When each seat's orders for a turn arrived here (caller's clock). @type {Map<number, number[]>} */
  const arrived = new Map();
  /** Hashes by turn, then seat. @type {Map<number, (number | undefined)[]>} */
  const hashes = new Map();
  let desyncAt = -1;

  /** @template T @param {Map<number, T[]>} m @param {number} t @returns {T[]} */
  const row = (m, t) => { let r = m.get(t); if (!r) { r = new Array(seats); m.set(t, r); } return r; };

  /** @param {number} t */
  function compare(t) {
    const r = hashes.get(t);
    if (!r) return;
    for (let s = 0; s < seats; s++) if (r[s] === undefined) return;
    if (r.some((h) => h !== r[0]) && (desyncAt < 0 || t < desyncAt)) desyncAt = t;
    hashes.delete(t);
  }

  return {
    /** Lock in this seat's orders for turn t and send them. @param {number} t @param {O} o @param {number} [now] */
    commit(t, o, now = 0) {
      if (row(orders, t)[local] !== undefined) return false;
      row(orders, t)[local] = o;
      row(arrived, t)[local] = now;
      send({ k: 'o', t, o });
      return true;
    },
    /**
     * An incoming message from `seat`. False if it breaks the protocol
     * (orders sent twice for one turn).
     * @param {number} seat @param {any} msg @param {number} [now]
     */
    receive(seat, msg, now = 0) {
      if (!msg || !Number.isInteger(msg.t) || seat === local || seat < 0 || seat >= seats) return true;
      if (msg.k === 'o') {
        const r = row(orders, msg.t);
        if (r[seat] !== undefined) return false;
        r[seat] = msg.o;
        row(arrived, msg.t)[seat] = now;
        return true;
      }
      if (msg.k === 'h' && Number.isInteger(msg.h)) {
        row(hashes, msg.t)[seat] = msg.h >>> 0;
        compare(msg.t);
      }
      return true;
    },
    /** Has `seat` locked in its orders for turn t? @param {number} t @param {number} seat */
    committed(t, seat) { return orders.get(t)?.[seat] !== undefined; },
    /** When `seat`'s orders for t were committed or arrived, or -1. @param {number} t @param {number} seat */
    arrivedAt(t, seat) { return arrived.get(t)?.[seat] ?? -1; },
    /** Every seat's orders for turn t are in. @param {number} t */
    ready(t) {
      const r = orders.get(t);
      if (!r) return false;
      for (let s = 0; s < seats; s++) if (r[s] === undefined) return false;
      return true;
    },
    /** Take every seat's orders for turn t, by seat, and forget them. @param {number} t */
    take(t) {
      const r = /** @type {O[]} */ (orders.get(t) ?? []);
      orders.delete(t);
      arrived.delete(t);
      return r;
    },
    /**
     * After resolving turn t: send this device's hash and compare. False if
     * the devices are known to disagree, here or at an earlier turn: when the
     * other seat's hash arrived first, this is where the comparison happens.
     * @param {number} t @param {number} hash @returns {boolean}
     */
    resolved(t, hash) {
      row(hashes, t)[local] = hash >>> 0;
      send({ k: 'h', t, h: hash >>> 0 });
      compare(t);
      return desyncAt < 0;
    },
    /** The first turn at which the devices disagreed, or -1. */
    get desyncAt() { return desyncAt; },
  };
}

/**
 * A turn clock: `ms` to act once started, or none at all when ms is 0.
 * The clock that matters belongs to the player it's timing: when it runs
 * out, that player's own device acts (commits or ends the turn), so both
 * devices stay in step. The other device only shows an estimate.
 * @param {number} ms
 */
export function createClock(ms) {
  let startedAt = -1;
  return {
    /** Length in ms; 0 means no clock. */
    ms,
    get running() { return ms > 0 && startedAt >= 0; },
    /** Start (once; a running clock keeps its start). @param {number} now */
    start(now) { if (ms > 0 && startedAt < 0) startedAt = now; },
    stop() { startedAt = -1; },
    /** Milliseconds left, or null when there's no clock running. @param {number} now */
    left(now) { return ms > 0 && startedAt >= 0 ? Math.max(0, ms - (now - startedAt)) : null; },
    /** @param {number} now */
    expired(now) { return ms > 0 && startedAt >= 0 && now - startedAt >= ms; },
  };
}

/**
 * Turn clock settings as players see them: seconds, or 'off'. The host's
 * choice travels in the deal.
 */
export const CLOCK_CHOICES = ['30', '60', '120', 'off'];
/** @param {string} choice @returns {number} milliseconds, 0 for none */
export const clockMs = (choice) => (choice === 'off' || !CLOCK_CHOICES.includes(choice) ? 0 : Number(choice) * 1000);

/**
 * How long past the other player's clock before this device offers to leave:
 * their device may be asleep (phones pause background tabs) and never send.
 */
export const STALL_GRACE_MS = 30000;
