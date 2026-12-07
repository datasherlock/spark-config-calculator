// @ts-check
/**
 * Example jobs to start from. Each sets a few inputs about the job and nothing else:
 * the platform, the cluster and every other value stay as they are. Pure.
 */

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./fields.js').InputKey} InputKey
 *
 * @typedef {Object} Example
 * @property {string} id
 * @property {string} name   what the chip says
 * @property {string} about  exactly what a click sets
 * @property {Partial<Inputs>} patch
 */

/** @type {Example[]} */
export const EXAMPLES = [
  {
    id: 'etl',
    name: '500 GB nightly ETL with a skewed join',
    about: 'Sets the data size to 500 GB and the skew to 10×: after a join, one partition is 10 times the usual size.',
    patch: { dataGb: 500, skew: 10 },
  },
  {
    id: 'pyspark',
    name: 'PySpark job',
    about: 'Sets the language to Python and the data size to 100 GB.',
    patch: { language: 'python', dataGb: 100 },
  },
  {
    id: 'small',
    name: 'Small 5 GB job',
    about: 'Sets the data size to 5 GB.',
    patch: { dataGb: 5 },
  },
];

/**
 * The inputs after an example is applied: the example's own values over what is there now.
 * @param {Example} example
 * @param {Inputs} current
 * @returns {Inputs}
 */
export function exampleInputs(example, current) {
  return { ...current, ...example.patch };
}

/**
 * True while the inputs still hold every value the example set. Any edit to one of them ends it.
 * @param {Example} example
 * @param {Inputs} inputs
 */
export function matchesExample(example, inputs) {
  return /** @type {InputKey[]} */ (Object.keys(example.patch)).every((key) => inputs[key] === example.patch[key]);
}

/**
 * The inputs a change really moved, in the order the inputs are declared.
 * @param {Inputs} before
 * @param {Inputs} after
 * @returns {InputKey[]}
 */
export function changedFields(before, after) {
  return /** @type {InputKey[]} */ (Object.keys(after)).filter((key) => before[key] !== after[key]);
}
