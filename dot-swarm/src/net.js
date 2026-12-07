// @ts-check
// Dot Swarm's protocol version. The transports live in multiplayer/: relay.js
// for the relay, broadcast.js for two tabs in one browser.

/** Bump when anything that affects the simulation or the protocol changes. */
export const PROTOCOL = 5;

/** @typedef {import('../../multiplayer/relay.js').Transport} Transport */
