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
 * @typedef {import('./fields.js').InputKey} InputKey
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
 * @typedef {'closed' | 'open' | 'docked'} InputsPlace  a drawer that is shut or open, or a panel that stays
 *
 * @typedef {Object} Ui
 * @property {boolean} includeDefaults
 * @property {string} commandId
 * @property {PartId | 'answer'} part  the part of the picture being explained, or how the whole answer was worked out
 * @property {number} step          which step of the worked answer is open
 * @property {InputsPlace} inputs   where the full list of inputs is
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
 * @property {(patch: Partial<Inputs>, options?: { label?: string, mergeKey?: string, flash?: boolean }) => void} change  flash: tint what the change moved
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
 * @property {(part: PartId | 'answer') => void} selectPart   explain a part of the picture, or the whole answer
 * @property {(place?: InputsPlace) => void} openInputs  show the full list of inputs: as a drawer, or docked
 * @property {() => void} closeInputs
 * @property {(id: import('./summary.js').BlankId, anchor: HTMLElement) => void} openBlank  open the control for one value, beside its chip
 * @property {(part: PartId | null) => void} highlight  light up a part without selecting it
 * @property {() => void} openCommands
 * @property {() => void} openAutoscale  step through how an autoscaling policy resizes the cluster
 * @property {() => void} copySummary    copy the cluster, the answer and the link as three lines
 * @property {(group: string, keys: InputKey[]) => void} revealInputs  open a group's More section and point at inputs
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
