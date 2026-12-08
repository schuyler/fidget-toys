// @ts-check
// The session layer for turn-based games: the hello/start/bye handshake,
// the per-game PROTOCOL check, game numbers (so a rematch ignores
// stragglers from the last game), peer-left and the statuses that end a
// session. Dot Swarm and Wooden Ships still carry their own copies of this
// in their main.js; Outleap and Star Troopers use this one.
//
// Seat 0 is the host, whose settings apply; seat 1 is the guest. The host
// deals (picks the seed and settings) and sends them in `start`; after that
// the game's own messages travel wrapped as { k: 'g', g: gameNo, m }.
//
// Rematches: either seat asks ({ k: 'rematch', g }); the other accepts (the
// guest with { k: 'rematch-yes', g }, the host by asking back, which is
// just starting it) or declines ({ k: 'rematch-no', g }). Both asking at
// once counts as agreeing. The host still deals, so start() and the game
// number stay the authority; `onRematch('agreed')` tells the host to deal.
//
// createSession does no DOM work and takes its transport from the caller,
// so it runs under node:test. createOnline (below) adds the lobby dialog
// and picks the transport from the page's ?relay=.

import { broadcastTransport } from './broadcast.js';
import { relayTransport, DEFAULT_RELAY, SEAT_TAKEN } from './relay.js';
import { createLobby, hostCode, cleanCode, rememberRoom } from './lobby.js';

/** @typedef {import('./relay.js').Transport} Transport */
/** @typedef {import('./relay.js').RelayEvent} RelayEvent */
/**
 * @typedef {'lobby'|'playing'|'version'|'desync'|'left'|'full'|'unreachable'|'lost'} Status
 */

/**
 * What changed about a rematch: the other player asked, they declined, or both
 * want one (host only: deal it with start()).
 * @typedef {'asked'|'declined'|'agreed'} RematchEvent
 */
/** Where a rematch stands for this device: nothing asked, this device asked (or accepted) and waits, or the other asked. @typedef {'none'|'asked'|'asking'} RematchState */

/** How long a guest waits before being told no one is hosting that code (it keeps waiting). */
export const NO_HOST_MS = 5000;
/** How often a guest repeats its hello until the host answers. */
const HELLO_MS = 500;

/** Statuses that end a session, and what to tell the player. */
export const STATUS_TEXT = /** @type {Record<Status, string>} */ ({
  lobby: '',
  playing: '',
  version: 'The other device is running a different version of the game. Reload both pages.',
  desync: 'The two devices worked out different games, so this one can\'t go on.',
  left: 'Your opponent left.',
  full: 'That room already has two players.',
  unreachable: 'Can\'t reach the game server.',
  lost: 'The connection was lost.',
});

/** True for a status that has ended the session. @param {Status} s */
export const ended = (s) => s !== 'lobby' && s !== 'playing';

/**
 * @template Deal
 * @param {{
 *   transport: Transport,
 *   role: 'host'|'guest',
 *   protocol: number,
 *   checkDeal: (raw: any) => Deal | null,
 *   onReady?: () => void,
 *   onStart: (deal: Deal, gameNo: number) => void,
 *   onMessage: (msg: any) => void,
 *   onStatus?: (status: Status) => void,
 *   onRematch?: (event: RematchEvent) => void,
 *   now?: () => number,
 * }} o
 */
export function createSession(o) {
  const { transport, role, protocol } = o;
  const now = o.now ?? (() => Date.now());
  const seat = role === 'host' ? 0 : 1;
  /** @type {Status} */
  let status = 'lobby';
  let gameNo = 0;
  let closed = false;
  /** @type {RematchState} */
  let rematch = 'none';
  const joinedAt = now();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let helloTimer = null;

  /** @param {Status} s */
  function setStatus(s) {
    if (status === s || ended(status)) return; // the first problem is the one shown
    status = s;
    if (ended(s)) stopHello();
    o.onStatus?.(s);
  }
  function stopHello() {
    if (helloTimer !== null) clearTimeout(helloTimer);
    helloTimer = null;
  }

  transport.onMessage((msg) => {
    if (closed || !msg || typeof msg !== 'object' || ended(status)) return;
    if (msg.k === 'hello' && role === 'host') {
      if (msg.v !== protocol) transport.send({ k: 'bye', why: 'version' });
      else if (status === 'lobby') o.onReady?.(); // the host deals: see start()
    } else if (msg.k === 'bye' && msg.why === 'version') {
      setStatus('version');
    } else if (msg.k === 'start' && role === 'guest') {
      const deal = o.checkDeal(msg.deal);
      if (msg.v !== protocol || !deal || !Number.isInteger(msg.g)) { setStatus('version'); return; }
      if (msg.g <= gameNo) return; // already playing that one
      gameNo = msg.g;
      stopHello();
      status = 'playing';
      rematch = 'none';
      o.onStatus?.('playing');
      o.onStart(deal, gameNo);
    } else if (msg.k === 'rematch' && msg.g === gameNo && status === 'playing') {
      if (rematch === 'asked') {
        // Both asked at once: that is agreement.
        if (role === 'host') agree(); else transport.send({ k: 'rematch-yes', g: gameNo });
      } else if (rematch === 'none') {
        rematch = 'asking';
        o.onRematch?.('asked');
      }
    } else if (msg.k === 'rematch-yes' && msg.g === gameNo && status === 'playing') {
      if (role === 'host' && rematch === 'asked') agree();
    } else if (msg.k === 'rematch-no' && msg.g === gameNo && status === 'playing') {
      if (rematch === 'asked') { rematch = 'none'; o.onRematch?.('declined'); }
    } else if (msg.k === 'desync' && msg.g === gameNo && status === 'playing') {
      setStatus('desync'); // the other device found the games differ, and has stopped
    } else if (msg.k === 'g' && msg.g === gameNo && status === 'playing') {
      o.onMessage(msg.m);
    }
  });

  /** Host: both seats want a rematch, so the game deals it. */
  function agree() {
    rematch = 'none';
    o.onRematch?.('agreed');
  }

  transport.onEvent((e) => {
    if (closed || ended(status)) return;
    if (e.type === 'peer-left') {
      // A guest leaving before the game starts just leaves the host waiting.
      if (status === 'playing' || role === 'guest') {
        setStatus('left');
        transport.close(); // free the seat: the game is over
      }
    } else {
      setStatus(e.code === SEAT_TAKEN ? 'full' : !e.opened ? 'unreachable' : 'lost');
    }
  });

  if (role === 'guest') {
    const hello = () => {
      if (closed || status !== 'lobby') return;
      transport.send({ k: 'hello', v: protocol });
      helloTimer = setTimeout(hello, HELLO_MS);
    };
    hello();
  }

  return {
    role,
    /** 0 for the host, 1 for the guest. */
    seat,
    get status() { return status; },
    get gameNo() { return gameNo; },
    /**
     * Host: deal a game (the first, or a rematch) and tell the guest.
     * Returns the new game number.
     * @param {Deal} deal
     */
    start(deal) {
      if (role !== 'host') throw new Error('only the host starts games');
      if (closed || ended(status)) return gameNo;
      gameNo++;
      status = 'playing';
      rematch = 'none';
      transport.send({ k: 'start', g: gameNo, v: protocol, deal });
      o.onStatus?.('playing');
      o.onStart(deal, gameNo);
      return gameNo;
    },
    get rematch() { return rematch; },
    /**
     * Ask for a rematch, or accept the other player's ask. The host accepting
     * deals at once; the guest accepting tells the host, who deals.
     */
    askRematch() {
      if (closed || status !== 'playing') return;
      if (rematch === 'none') {
        rematch = 'asked';
        transport.send({ k: 'rematch', g: gameNo });
      } else if (rematch === 'asking') {
        if (role === 'host') agree();
        else { rematch = 'asked'; transport.send({ k: 'rematch-yes', g: gameNo }); }
      }
    },
    /** Decline the other player's ask. */
    declineRematch() {
      if (closed || status !== 'playing' || rematch !== 'asking') return;
      rematch = 'none';
      transport.send({ k: 'rematch-no', g: gameNo });
    },
    /** Send a game message to the other seat, tagged with this game's number. @param {object} m */
    send(m) {
      if (!closed && status === 'playing') transport.send({ k: 'g', g: gameNo, m });
    },
    /**
     * The game found the two devices disagree. The other device is told, since
     * this one sends nothing more and it would wait for a move that never comes.
     */
    desync() {
      if (!closed && status === 'playing') transport.send({ k: 'desync', g: gameNo });
      setStatus('desync');
    },
    /** Guest: still waiting long enough that nobody seems to be hosting this code. */
    noHost() { return role === 'guest' && status === 'lobby' && now() - joinedAt > NO_HOST_MS; },
    stats() { return transport.stats(); },
    /** Leave on purpose. */
    close() {
      if (closed) return;
      closed = true;
      stopHello();
      transport.close();
    },
  };
}

/** @template Deal @typedef {ReturnType<typeof createSession<Deal>>} Session */

/**
 * Pick a transport from ?relay=: `bc` is two tabs of one browser, a ws(s)://
 * URL is that relay, and nothing is the deployed default.
 * @param {string} game @param {string} room @param {number} seat
 * @param {string|null} relayParam @param {{ ping?: boolean }} [opts]
 * @returns {Transport}
 */
export function openTransport(game, room, seat, relayParam, opts = {}) {
  return relayParam === 'bc'
    ? broadcastTransport(game, room, seat)
    : relayTransport(relayParam || DEFAULT_RELAY, game, room, seat, opts);
}

/**
 * The browser side of going online: the Play online / Join with code lobby,
 * ?room= links, and one session at a time. The game supplies a <dialog> for
 * the lobby (styled with the lobby's class names: pills, pill, primary, hint).
 *
 * The host's `onReady` is called when a guest arrives; it deals and calls
 * session.start(deal). Both sides' `onStart` is then called with the deal
 * (on the host, from inside start(), which is also how rematches begin).
 *
 * @template Deal
 * @param {{
 *   game: string,
 *   protocol: number,
 *   lobby: HTMLDialogElement,
 *   checkDeal: (raw: any) => Deal | null,
 *   onReady: (session: Session<Deal>) => void,
 *   onStart: (deal: Deal, session: Session<Deal>) => void,
 *   onMessage: (msg: any, session: Session<Deal>) => void,
 *   onStatus: (status: Status, session: Session<Deal>) => void,
 *   onRematch?: (event: 'asked'|'declined', session: Session<Deal>) => void,
 *   onBack: () => void,
 *   query?: URLSearchParams,
 *   debug?: boolean,
 * }} o
 */
export function createOnline(o) {
  const query = o.query ?? new URLSearchParams(location.search);
  const relayParam = query.get('relay');
  /** @type {Session<Deal> | null} */
  let session = null;

  /** The link that brings the other player into this room as guest. */
  const linkFor = (/** @type {string} */ code) => {
    const relay = relayParam ? `&relay=${encodeURIComponent(relayParam)}` : '';
    return `${location.origin}${location.pathname}?room=${code}${relay}`;
  };

  /** @param {string} room @param {'host'|'guest'} role */
  function begin(room, role) {
    leave(false);
    const seat = role === 'host' ? 0 : 1;
    const transport = openTransport(o.game, room, seat, relayParam, { ping: !!o.debug });
    /** @type {Session<Deal>} */
    const s = createSession({
      transport, role, protocol: o.protocol, checkDeal: o.checkDeal,
      onReady() { if (session === s) { lobby.close(); o.onReady(s); } },
      onStart(deal) { if (session === s) { lobby.close(); o.onStart(deal, s); } },
      onRematch(ev) {
        if (session !== s) return;
        if (ev === 'agreed') o.onReady(s); // the host deals the rematch, as it dealt the first game
        else o.onRematch?.(ev, s);
      },
      onMessage(m) { if (session === s) o.onMessage(m, s); },
      onStatus(st) {
        if (session !== s) return;
        if (ended(st)) lobby.close();
        o.onStatus(st, s);
      },
    });
    session = s;
    return s;
  }

  /** @param {boolean} [back] also call the game's onBack */
  function leave(back = true) {
    if (session) session.close();
    session = null;
    lobby.close();
    if (back) o.onBack();
  }

  const lobby = createLobby(o.lobby, {
    onJoin(code) { lobby.close(); begin(code, 'guest'); },
    onBack: () => leave(true),
    onHome: () => { leave(false); location.href = '../'; },
  });

  return {
    get session() { return session; },
    /** Make a room and wait in it as host. */
    host() {
      const code = hostCode();
      const s = begin(code, 'host');
      lobby.openHosting(code, linkFor(code));
      return s;
    },
    /** Ask for a code to join. */
    join() { lobby.openJoin(); },
    /** ?room=CODE joins straight away as guest (that's what shared links are); &host hosts instead. */
    fromQuery() {
      const room = query.get('room');
      if (!room) return null;
      const code = cleanCode(room);
      rememberRoom(code); // so Join with code offers it again after leaving
      return begin(code, query.has('host') ? 'host' : 'guest');
    },
    /** End the session; with back, the game goes back to its menu. */
    leave,
  };
}
