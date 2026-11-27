// @ts-check
/** The shape of what the views draw, and the actions they may trigger. */
import { calculate } from './engine.js';
import { buildChecks, buildSettings } from './explain.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./engine.js').Result} Result
 * @typedef {import('./explain.js').Setting} Setting
 * @typedef {import('./explain.js').Check} Check
 * @typedef {import('./store.js').Scenario} Scenario
 * @typedef {import('./sources.js').SourceId} SourceId
 *
 * @typedef {Object} Evaluation
 * @property {Inputs} inputs
 * @property {Result} result
 * @property {Setting[]} settings
 * @property {Check[]} checks
 *
 * @typedef {Evaluation & { id: string, name: string }} NamedEvaluation
 *
 * @typedef {import('./parts.js').PartId} PartId
 *
 * @typedef {'explain' | 'checks' | 'settings'} InspectorTab
 * @typedef {'inputs' | 'picture' | 'details'} Pane
 *
 * @typedef {Object} Ui
 * @property {boolean} includeDefaults
 * @property {string} commandId
 * @property {PartId} part          the part of the picture being explained
 * @property {InspectorTab} tab
 * @property {'typical' | 'driver'} node  which node the picture zooms into
 * @property {Pane} pane            the panel shown on small screens
 * @property {string} openSetting   key of the setting whose reason is open
 *
 * @typedef {Object} HistoryState
 * @property {boolean} canUndo
 * @property {boolean} canRedo
 * @property {string} undoLabel
 * @property {string} redoLabel
 *
 * @typedef {Object} Model
 * @property {Evaluation} now
 * @property {NamedEvaluation | null} baseline
 * @property {NamedEvaluation[]} scenarios
 * @property {HistoryState} history
 * @property {boolean} isDefault
 * @property {Ui} ui
 *
 * @typedef {Object} InfoContent
 * @property {string} title
 * @property {string} [property]
 * @property {string} text
 * @property {SourceId[]} sources
 *
 * @typedef {Object} Actions
 * @property {(patch: Partial<Inputs>, options?: { label?: string, mergeKey?: string }) => void} change
 * @property {() => void} undo
 * @property {() => void} redo
 * @property {() => void} reset
 * @property {() => void} saveScenario
 * @property {(id: string) => void} loadScenario
 * @property {(id: string) => void} deleteScenario
 * @property {(id: string, name: string) => void} renameScenario
 * @property {(id: string | null) => void} setBaseline
 * @property {() => void} openCompare
 * @property {() => void} copyLink
 * @property {(text: string, message: string) => void} copy
 * @property {(patch: Partial<Ui>) => void} setUi
 * @property {(anchor: HTMLElement, info: InfoContent) => void} showInfo
 * @property {(part: PartId) => void} selectPart   explain a part of the picture
 * @property {(part: PartId | null) => void} highlight  light up a part without selecting it
 * @property {() => void} openCommands
 * @property {(id: string) => void} openTerm   explain a term in plain words, with a diagram
 */

/**
 * @param {Inputs} inputs
 * @returns {Evaluation}
 */
export function evaluate(inputs) {
  const result = calculate(inputs);
  return { inputs, result, settings: buildSettings(result), checks: buildChecks(result) };
}
