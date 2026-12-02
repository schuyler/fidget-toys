// @ts-check
// Plain-data helpers for a game's sound parameters (the PARAMS a game's
// audio.js exports): copying them, finding what changed, applying a saved
// change, and choosing a slider's range for a number. Used by the sound
// workshop (synth/workshop/); no DOM and no audio, so it's tested in node.

/** @typedef {number | string | boolean | ParamList | ParamTree} ParamValue */
/** @typedef {ParamValue[]} ParamList */
/** @typedef {{ [k: string]: ParamValue }} ParamTree */

/** A deep copy of plain data. @template T @param {T} v @returns {T} */
export function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What differs in `cur` from `base`, as a sparse tree (arrays are compared
 * and kept whole), or undefined when nothing does.
 * @param {any} base @param {any} cur @returns {ParamValue | undefined}
 */
export function diff(base, cur) {
  if (isObj(base) && isObj(cur)) {
    /** @type {Record<string, ParamValue>} */
    const out = {};
    for (const k of Object.keys(cur)) {
      const d = diff(base[k], cur[k]);
      if (d !== undefined) out[k] = d;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return JSON.stringify(base) === JSON.stringify(cur) ? undefined : clone(cur);
}

/**
 * Writes a sparse tree from diff() into `target`, in place (so a synth that
 * holds `target` hears the change). Keys `target` doesn't have are skipped
 * and returned, so a stale saved version can't add parameters no sound reads.
 * @param {Record<string, any>} target @param {Record<string, any>} patch @param {string} [at]
 * @returns {string[]} the paths that were skipped
 */
export function apply(target, patch, at = '') {
  /** @type {string[]} */
  const skipped = [];
  for (const [k, v] of Object.entries(patch)) {
    const path = at ? `${at}.${k}` : k;
    if (!(k in target)) { skipped.push(path); continue; }
    if (isObj(target[k]) && isObj(v)) skipped.push(...apply(target[k], v, path));
    else if (typeof target[k] === typeof v || (Array.isArray(target[k]) && Array.isArray(v))) target[k] = clone(v);
    else skipped.push(path);
  }
  return skipped;
}

/**
 * A slider for one number, guessed from its name and default value when
 * no range is given. Frequencies and Q get a log scale.
 * @param {string} key the parameter's own name, e.g. `f0` or `dur`
 * @param {number} value its default
 * @returns {{ min: number, max: number, step: number, log: boolean }}
 */
export function rangeFor(key, value) {
  const k = key.toLowerCase();
  if (/^(max|n|count)$/.test(k)) return { min: 0, max: Math.max(8, value * 3), step: 1, log: false };
  if (k === 'q') return { min: 0.1, max: 30, step: 0, log: true };
  if (k === 'wave') return { min: 0, max: 0, step: 0, log: false };
  // a frequency: a named one, or any value big enough to be Hz
  const freqish = /^(f|f0|f1|root|lo|spread)$|^(f0|f1|root)|hz$/.test(k) || /(dark|sharp)$/.test(k);
  if (freqish && value > 0 && !/m$/.test(key)) {
    return { min: Math.max(10, value / 8), max: Math.min(20000, value * 8), step: 0, log: true };
  }
  if (value === 0) return { min: 0, max: 1, step: 0.001, log: false };
  const top = Math.abs(value) * 4;
  return { min: value < 0 ? -top : 0, max: top, step: niceStep(top), log: false };
}

/** A step about a thousandth of the span, on 1, 2 or 5. @param {number} span */
function niceStep(span) {
  const raw = span / 1000;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 2 ? 1 : m < 5 ? 2 : 5) * p;
}

/**
 * Every number in a tree, as [path, key, value], depth first, for laying
 * out controls. Array elements get their index as the key.
 * @param {ParamValue} tree @param {string} [at]
 * @returns {[string, string, ParamValue][]}
 */
export function leaves(tree, at = '') {
  /** @type {[string, string, ParamValue][]} */
  const out = [];
  const entries = Array.isArray(tree) ? tree.map((v, i) => [String(i), v]) : isObj(tree) ? Object.entries(tree) : [];
  for (const [k, v] of /** @type {[string, ParamValue][]} */ (entries)) {
    const path = at ? `${at}.${k}` : k;
    if (isObj(v) || Array.isArray(v)) out.push(...leaves(v, path));
    else out.push([path, k, v]);
  }
  return out;
}

/** Reads a dotted path. @param {any} tree @param {string} path */
export function getPath(tree, path) {
  return path.split('.').reduce((o, k) => o?.[k], tree);
}

/** Writes a dotted path in place. @param {any} tree @param {string} path @param {ParamValue} v */
export function setPath(tree, path, v) {
  const ks = path.split('.');
  const last = /** @type {string} */ (ks.pop());
  const o = ks.reduce((o, k) => o[k], tree);
  o[last] = v;
}
