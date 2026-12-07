// @ts-check
/**
 * State handling that does not touch the page: undo and redo, share links, saved scenarios.
 * Pure, so it runs under node --test.
 */
import { DEFAULT_INPUTS } from './engine.js';
import { FIELDS, PLATFORM_DEFAULTS, coerce, sanitize } from './fields.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 *
 * @typedef {Object} Entry
 * @property {Inputs} inputs
 * @property {string} label    what changed to reach this state
 * @property {string} mergeKey
 * @property {number} at
 */

/** Changes to the same field inside this window count as one undo step. */
export const MERGE_WINDOW_MS = 900;

/**
 * @param {Inputs} a
 * @param {Inputs} b
 */
export function sameInputs(a, b) {
  return FIELDS.every((field) => a[field.key] === b[field.key]);
}

/** Undo and redo over whole input states. */
export class History {
  /**
   * @param {Inputs} initial
   * @param {number} [limit]
   */
  constructor(initial, limit = 200) {
    /** @type {Entry[]} */
    this.past = [];
    /** @type {Entry} */
    this.current = { inputs: initial, label: '', mergeKey: '', at: 0 };
    /** @type {Entry[]} */
    this.future = [];
    this.limit = limit;
  }

  /** @returns {Inputs} */
  get inputs() {
    return this.current.inputs;
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  /** Label of the change that undo would revert. */
  get undoLabel() {
    return this.canUndo ? this.current.label : '';
  }

  /** Label of the change that redo would re-apply. */
  get redoLabel() {
    return this.future[this.future.length - 1]?.label ?? '';
  }

  /**
   * Records a new state. Returns false when nothing changed.
   * @param {Inputs} inputs
   * @param {string} label
   * @param {string} [mergeKey]  same key within MERGE_WINDOW_MS extends the previous step
   * @param {number} [now]
   */
  push(inputs, label, mergeKey = '', now = Date.now()) {
    if (sameInputs(inputs, this.current.inputs)) return false;
    const merging =
      mergeKey !== '' &&
      this.current.mergeKey === mergeKey &&
      now - this.current.at <= MERGE_WINDOW_MS &&
      this.past.length > 0;
    if (merging) {
      const before = this.past[this.past.length - 1];
      if (before && sameInputs(before.inputs, inputs)) {
        // The burst of edits ended where it began: drop the step.
        this.past.pop();
        this.current = before;
      } else {
        this.current = { inputs, label, mergeKey, at: now };
      }
    } else {
      this.past.push(this.current);
      if (this.past.length > this.limit) this.past.shift();
      this.current = { inputs, label, mergeKey, at: now };
    }
    this.future = [];
    return true;
  }

  /** @returns {string | null} label of the change that was undone */
  undo() {
    const previous = this.past.pop();
    if (!previous) return null;
    const undone = this.current;
    this.future.push(undone);
    // Reset the timestamp so the next edit never merges into a restored state.
    this.current = { ...previous, at: 0 };
    return undone.label;
  }

  /** @returns {string | null} label of the change that was re-applied */
  redo() {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(this.current);
    this.current = { ...next, at: 0 };
    return next.label;
  }
}

/**
 * The value a link leaves out for one input: the default of the platform the link names.
 * Only three inputs differ by platform; every other input has one default.
 * @param {Inputs['manager']} manager
 * @param {keyof Inputs} key
 */
function linkDefault(manager, key) {
  /** @type {Partial<Inputs>} */
  const platform = PLATFORM_DEFAULTS[manager];
  return key in platform ? platform[key] : DEFAULT_INPUTS[key];
}

/**
 * Share-link text: only values that differ from the defaults of the chosen platform, with short names.
 * @param {Inputs} inputs
 * @returns {string}
 */
export function encodeInputs(inputs) {
  const params = new URLSearchParams();
  for (const field of FIELDS) {
    const value = inputs[field.key];
    if (value === linkDefault(inputs.manager, field.key) || value === null) continue;
    params.set(field.code, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
  }
  return params.toString();
}

/**
 * A link that names a platform and nothing else opens that platform with its own defaults,
 * the same as picking the platform on a fresh page.
 * @param {string} text  what encodeInputs produced, with or without a leading #
 * @returns {Inputs}
 */
export function decodeInputs(text) {
  const params = new URLSearchParams(text.replace(/^#/, ''));
  /** @type {Record<string, unknown>} */
  const raw = {};
  /** @type {Set<string>} */
  const stated = new Set();
  for (const field of FIELDS) {
    const value = params.get(field.code);
    if (value === null) continue;
    raw[field.key] = value;
    if (coerce(field, value) !== undefined) stated.add(field.key);
  }
  const inputs = sanitize(raw);
  /** @type {Record<string, unknown>} */
  const filled = { ...inputs };
  for (const [key, value] of Object.entries(PLATFORM_DEFAULTS[inputs.manager])) {
    if (!stated.has(key)) filled[key] = value;
  }
  return sanitize(filled);
}

/**
 * @typedef {Object} Scenario
 * @property {string} id
 * @property {string} name
 * @property {Inputs} inputs
 */

export const MAX_SCENARIOS = 4;

/**
 * First unused letter: A, B, C...
 * @param {Scenario[]} scenarios
 */
export function nextScenarioName(scenarios) {
  const taken = new Set(scenarios.map((scenario) => scenario.name));
  for (let code = 65; code <= 90; code++) {
    const name = String.fromCharCode(code);
    if (!taken.has(name)) return name;
  }
  return `S${scenarios.length + 1}`;
}

/**
 * Reads scenarios saved by an earlier visit. Anything malformed is dropped.
 * @param {string | null} json
 * @returns {Scenario[]}
 */
export function parseScenarios(json) {
  if (!json) return [];
  try {
    const data = JSON.parse(json);
    if (!Array.isArray(data)) return [];
    /** @type {Scenario[]} */
    const scenarios = [];
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const { id, name, inputs } = /** @type {Record<string, unknown>} */ (item);
      if (typeof id !== 'string' || typeof name !== 'string' || !inputs || typeof inputs !== 'object') continue;
      scenarios.push({
        id,
        name: name.slice(0, 24),
        inputs: sanitize(/** @type {Record<string, unknown>} */ (inputs)),
      });
    }
    return scenarios.slice(0, MAX_SCENARIOS);
  } catch {
    return [];
  }
}
