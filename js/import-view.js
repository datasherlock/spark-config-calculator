// @ts-check
/** Dialog for pasting an existing Spark config, previewing parsed settings and findings, and auditing in the calculator. */
import { h, icon } from './dom.js';
import { plural } from './format.js';
import { FORMAT_LABELS, IMPORT_SAMPLES, parseSparkConfig } from './import.js';
import { sourceList } from './sources-view.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./import.js').ConfigFormat} ConfigFormat
 * @typedef {import('./import.js').ImportFinding} ImportFinding
 * @typedef {import('./import.js').MatchedSetting} MatchedSetting
 * @typedef {import('./import.js').ParsedConfig} ParsedConfig
 *
 * @typedef {Object} ImportApplyPayload
 * @property {Partial<Inputs>} patch
 * @property {MatchedSetting[]} matched
 * @property {ImportFinding[]} findings
 * @property {ConfigFormat} format
 *
 * @typedef {Object} ImportDialogOptions
 * @property {(payload: ImportApplyPayload) => void} onApply
 * @property {() => Inputs} getInputs
 */

/**
 * Renders one config-level finding with optional copyable tip and verified documentation links.
 * @param {ImportFinding} finding
 * @returns {HTMLElement}
 */
function renderFinding(finding) {
  const isWarn = finding.level === 'warn';
  const details = finding.sources.length
    ? h(
        'details',
        { class: 'why import-finding-sources' },
        h('summary', null, 'Where this comes from', icon('chevron')),
        sourceList(finding.sources),
      )
    : null;
  return h(
    'li',
    { class: isWarn ? 'import-finding is-warn' : 'import-finding is-info' },
    icon(isWarn ? 'warning' : 'info'),
    h(
      'div',
      { class: 'import-finding-body' },
      h('p', { class: 'import-finding-title', text: finding.title }),
      h('p', { class: 'import-finding-text', text: finding.text }),
      finding.tip ? h('p', { class: 'import-finding-tip' }, 'Tip: ', h('code', { text: finding.tip })) : null,
      details,
    ),
  );
}

/**
 * Mounts the Paste and Audit dialog inside the given `<dialog>` element.
 * @param {HTMLDialogElement} dialogEl
 * @param {ImportDialogOptions} options
 * @returns {{ el: HTMLDialogElement, open: () => void, close: () => void }}
 */
export function createImportDialog(dialogEl, { onApply, getInputs }) {
  dialogEl.setAttribute('data-native-undo', '');
  dialogEl.setAttribute('aria-labelledby', 'import-title');

  const textarea = h('textarea', {
    id: 'import-text',
    class: 'import-textarea',
    rows: '7',
    spellcheck: 'false',
    autocomplete: 'off',
    placeholder: 'spark-submit --master yarn --executor-cores 4 --executor-memory 12g ...',
  });

  const sampleButtons = IMPORT_SAMPLES.map((sample) =>
    h('button', {
      type: 'button',
      class: 'example-chip import-sample',
      text: sample.label,
      dataset: { sample: sample.id },
      onclick: () => {
        textarea.value = sample.text;
        updatePreview();
        applyBtn.focus();
      },
    }),
  );

  const samplesRow = h(
    'div',
    { class: 'import-samples', role: 'group', 'aria-label': 'Sample configurations' },
    h('span', { class: 'import-samples-label', text: 'Try a sample:' }),
    ...sampleButtons,
  );

  const statusText = h('p', { class: 'import-status' });
  const matchedList = h('ul', { class: 'import-matched', hidden: true, 'aria-label': 'Recognized settings' });
  const findingsList = h('ul', { class: 'import-findings', hidden: true, 'aria-label': 'Config findings' });
  const ignoredSummary = h('summary');
  const ignoredList = h('ul', { class: 'import-ignored-list' });
  const ignoredDetails = h('details', { class: 'import-ignored', hidden: true }, ignoredSummary, ignoredList);

  const preview = h(
    'div',
    { class: 'import-preview', 'aria-live': 'polite' },
    statusText,
    matchedList,
    findingsList,
    ignoredDetails,
  );

  const clearBtn = h('button', {
    type: 'button',
    class: 'text-button import-clear',
    text: 'Clear',
    disabled: true,
    onclick: () => {
      textarea.value = '';
      updatePreview();
      textarea.focus();
    },
  });

  const closeBtn = h('button', {
    type: 'button',
    class: 'text-button import-cancel',
    text: 'Close',
    onclick: () => dialogEl.close(),
  });

  const applyBtn = h('button', {
    type: 'button',
    class: 'filled-button import-apply',
    text: 'Audit in calculator',
    disabled: true,
    onclick: () => apply(),
  });

  dialogEl.replaceChildren(
    h(
      'header',
      { class: 'dialog-head' },
      h(
        'div',
        { class: 'import-head-text' },
        h('h2', { id: 'import-title', text: 'Paste and audit a config' }),
        h('p', {
          class: 'import-head-note',
          text: 'Paste spark-submit, gcloud dataproc, spark-defaults.conf, a Python or JSON dict, or Kubernetes YAML. Your cluster size stays untouched unless the text sets it.',
        }),
      ),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => dialogEl.close() }, icon('close')),
    ),
    h(
      'div',
      { class: 'dialog-body import-body' },
      samplesRow,
      h('label', { class: 'visually-hidden', for: 'import-text', text: 'Spark configuration to audit' }),
      textarea,
      preview,
      h('div', { class: 'import-actions' }, clearBtn, h('div', { class: 'import-actions-end' }, closeBtn, applyBtn)),
    ),
  );

  dialogEl.addEventListener('click', (event) => {
    if (event.target === dialogEl) dialogEl.close();
  });

  /** @type {ParsedConfig} */
  let parsed = parseSparkConfig('', getInputs());

  function updatePreview() {
    const raw = textarea.value;
    parsed = parseSparkConfig(raw, getInputs());
    const hasText = raw.trim().length > 0;
    const canApply = parsed.matched.length > 0 && Object.keys(parsed.patch).length > 0;

    clearBtn.disabled = !hasText;
    applyBtn.disabled = !canApply;

    sampleButtons.forEach((btn, index) => {
      const sample = IMPORT_SAMPLES[index];
      btn.setAttribute('aria-pressed', String(Boolean(sample && raw.trim() === sample.text.trim())));
    });

    if (!hasText) {
      statusText.textContent = 'Paste a command or config above, or pick a sample to inspect it.';
      matchedList.hidden = true;
      findingsList.hidden = true;
      ignoredDetails.hidden = true;
      return;
    }

    if (parsed.matched.length === 0) {
      statusText.textContent =
        parsed.findings.length > 0
          ? `Detected ${FORMAT_LABELS[parsed.format]}. No sizing inputs to apply, but ${plural(parsed.findings.length, 'note')} found below.`
          : 'No Spark sizing flags recognized yet. Try spark-submit, gcloud --properties, spark-defaults.conf, a dict, or Kubernetes YAML.';
      matchedList.hidden = true;
    } else {
      statusText.textContent = `Detected ${FORMAT_LABELS[parsed.format]} · ${plural(parsed.matched.length, 'setting')} recognized`;
      matchedList.hidden = false;
      matchedList.replaceChildren(
        ...parsed.matched.map((item) =>
          h(
            'li',
            { class: 'import-pill', title: item.raw },
            h('span', { class: 'import-pill-label', text: item.label }),
            h('strong', { class: 'import-pill-value', text: item.value }),
          ),
        ),
      );
    }

    findingsList.hidden = parsed.findings.length === 0;
    if (parsed.findings.length > 0) {
      findingsList.replaceChildren(...parsed.findings.map(renderFinding));
    }

    ignoredDetails.hidden = parsed.ignored.length === 0;
    if (parsed.ignored.length > 0) {
      ignoredSummary.replaceChildren(`Not modeled (${parsed.ignored.length})`, icon('chevron'));
      ignoredList.replaceChildren(...parsed.ignored.map((key) => h('li', null, h('code', { text: key }))));
    }
  }

  function apply() {
    if (parsed.matched.length === 0 || Object.keys(parsed.patch).length === 0) return;
    const payload = {
      patch: parsed.patch,
      matched: parsed.matched,
      findings: parsed.findings,
      format: parsed.format,
    };
    dialogEl.close();
    onApply(payload);
  }

  textarea.addEventListener('input', updatePreview);
  textarea.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !applyBtn.disabled) {
      event.preventDefault();
      apply();
    }
  });

  updatePreview();

  return {
    el: dialogEl,
    open() {
      updatePreview();
      if (!dialogEl.open) dialogEl.showModal();
      textarea.focus();
    },
    close() {
      if (dialogEl.open) dialogEl.close();
    },
  };
}
