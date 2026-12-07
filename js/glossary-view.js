// @ts-check
/** The card that explains one term: plain words, a small diagram, where it is in your layout, and sources. */
import { h, icon } from './dom.js';
import { int, plural, size } from './format.js';
import { TERMS, termFor } from './glossary.js';
import { describePart } from './parts.js';
import { CALCULATOR_NAMES, calculatorAdvice } from './advice.js';
import { sourceList } from './sources-view.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./glossary.js').DiagramId} DiagramId
 */

/**
 * The diagrams. Fixed drawings: no user text goes into them. Each piece carries data-k with the
 * names it answers to, and the card lights up the piece the term is about.
 * @type {Record<DiagramId, string>}
 */
const DIAGRAMS = {
  memory: `
    <svg viewBox="0 0 380 170" role="img" aria-label="An executor container with its memory regions">
      <rect class="g-box" data-k="container" x="4" y="22" width="372" height="130" rx="12"/>
      <text class="g-label" x="14" y="16">Container or pod: what the cluster gives one executor</text>
      <rect class="g-box" data-k="heap" x="14" y="46" width="278" height="96" rx="9"/>
      <text class="g-label" x="24" y="63">JVM heap (executor memory)</text>
      <rect class="g-box" data-k="execution" x="24" y="72" width="88" height="60" rx="6"/>
      <text class="g-label" x="68" y="100" text-anchor="middle">Execution</text>
      <text class="g-note" x="68" y="115" text-anchor="middle">working space</text>
      <path class="g-swap" d="M108 102h14m-4-4 4 4-4 4m-6-4h-4m4-4-4 4 4 4"/>
      <rect class="g-box" data-k="storage" x="118" y="72" width="76" height="60" rx="6"/>
      <text class="g-label" x="156" y="100" text-anchor="middle">Storage</text>
      <text class="g-note" x="156" y="115" text-anchor="middle">cached data</text>
      <rect class="g-box" data-k="user" x="200" y="72" width="62" height="60" rx="6"/>
      <text class="g-label" x="231" y="100" text-anchor="middle">Your</text>
      <text class="g-label" x="231" y="114" text-anchor="middle">objects</text>
      <rect class="g-box" data-k="reserved" x="268" y="72" width="16" height="60" rx="5"/>
      <rect class="g-box" data-k="overhead" x="300" y="46" width="32" height="96" rx="9"/>
      <text class="g-label" x="316" y="94" text-anchor="middle" transform="rotate(90 316 94)">Overhead</text>
      <rect class="g-box" data-k="offheap" x="338" y="46" width="30" height="96" rx="9"/>
      <text class="g-label" x="353" y="94" text-anchor="middle" transform="rotate(90 353 94)">Off-heap</text>
      <text class="g-note" x="190" y="166" text-anchor="middle">Not to scale. The live picture behind this card is.</text>
    </svg>`,
  cluster: `
    <svg viewBox="0 0 380 170" role="img" aria-label="A driver and two worker nodes with executors">
      <rect class="g-box" data-k="driver" x="6" y="58" width="92" height="54" rx="10"/>
      <text class="g-label" x="52" y="82" text-anchor="middle">Driver</text>
      <text class="g-note" x="52" y="98" text-anchor="middle">plans the job</text>
      <path class="g-line" d="M98 76 132 42M98 94l34 34"/>
      <g>
        <rect class="g-box" data-k="node" x="132" y="6" width="242" height="72" rx="12"/>
        <text class="g-note" x="142" y="21">Worker node</text>
        <rect class="g-box" data-k="executor" x="142" y="28" width="96" height="42" rx="8"/>
        <text class="g-label" x="150" y="45">Executor</text>
        <rect class="g-chip" data-k="core" x="150" y="52" width="12" height="12" rx="3"/><rect class="g-chip" data-k="core" x="166" y="52" width="12" height="12" rx="3"/><rect class="g-chip" data-k="core" x="182" y="52" width="12" height="12" rx="3"/>
        <rect class="g-box" data-k="executor" x="246" y="28" width="96" height="42" rx="8"/>
        <text class="g-label" x="254" y="45">Executor</text>
        <rect class="g-chip" data-k="core" x="254" y="52" width="12" height="12" rx="3"/><rect class="g-chip" data-k="core" x="270" y="52" width="12" height="12" rx="3"/><rect class="g-chip" data-k="core" x="286" y="52" width="12" height="12" rx="3"/>
      </g>
      <g>
        <rect class="g-box" data-k="node" x="132" y="92" width="242" height="72" rx="12"/>
        <text class="g-note" x="142" y="107">Worker node</text>
        <rect class="g-box" data-k="executor" x="142" y="114" width="96" height="42" rx="8"/>
        <text class="g-label" x="150" y="131">Executor</text>
        <rect class="g-chip" data-k="core" x="150" y="138" width="12" height="12" rx="3"/><rect class="g-chip" data-k="core" x="166" y="138" width="12" height="12" rx="3"/><rect class="g-chip" data-k="core" x="182" y="138" width="12" height="12" rx="3"/>
        <rect class="g-box" data-k="am" x="246" y="114" width="52" height="42" rx="8"/>
        <text class="g-label" x="272" y="139" text-anchor="middle">AM</text>
      </g>
    </svg>`,
  flow: `
    <svg viewBox="0 0 380 170" role="img" aria-label="Data cut into partitions, read by tasks, then shuffled into new partitions">
      <text class="g-note" x="34" y="14" text-anchor="middle">Partitions</text>
      <text class="g-note" x="120" y="14" text-anchor="middle">Tasks</text>
      <text class="g-note" x="222" y="14" text-anchor="middle">Shuffle</text>
      <text class="g-note" x="330" y="14" text-anchor="middle">New partitions</text>
      <rect class="g-box" data-k="partition" x="8" y="22" width="52" height="20" rx="5"/><rect class="g-box" data-k="partition" x="8" y="48" width="52" height="20" rx="5"/><rect class="g-box" data-k="partition" x="8" y="74" width="52" height="20" rx="5"/><rect class="g-box" data-k="partition" x="8" y="100" width="52" height="20" rx="5"/><rect class="g-box" data-k="partition" x="8" y="126" width="52" height="20" rx="5"/>
      <path class="g-line" d="M60 32h46M60 58h46M60 84h46M60 110h46M60 136h46"/>
      <circle class="g-box" data-k="task" cx="120" cy="32" r="10"/><circle class="g-box" data-k="task" cx="120" cy="58" r="10"/><circle class="g-box" data-k="task" cx="120" cy="84" r="10"/><circle class="g-box" data-k="task" cx="120" cy="110" r="10"/><circle class="g-box" data-k="task" cx="120" cy="136" r="10"/>
      <g class="g-line" data-k="shuffle"><path d="M130 32 300 40M130 32l170 96M130 58 300 40M130 58l170 34M130 84 300 40M130 84l170 44M130 110 300 40M130 110l170-18M130 136 300 40M130 136l170 22"/></g>
      <rect class="g-box" data-k="skew" x="300" y="22" width="66" height="52" rx="6"/>
      <text class="g-note" x="333" y="52" text-anchor="middle">a big one</text>
      <rect class="g-box" data-k="partition" x="300" y="82" width="66" height="18" rx="5"/><rect class="g-box" data-k="partition" x="300" y="106" width="66" height="18" rx="5"/><rect class="g-box" data-k="partition" x="300" y="130" width="66" height="18" rx="5"/><rect class="g-box" data-k="partition" x="300" y="154" width="66" height="12" rx="5"/>
    </svg>`,
  rounds: `
    <svg viewBox="0 0 380 170" role="img" aria-label="Twenty-four partitions worked through by eight cores in three rounds">
      <text class="g-label" x="6" y="16">8 cores, 24 partitions: 3 rounds</text>
      <g data-k="rounds">
        <text class="g-note" x="6" y="52">Round 1</text><text class="g-note" x="6" y="96">Round 2</text><text class="g-note" x="6" y="140">Round 3</text>
        <g class="g-chips">
          <rect x="70" y="34" width="28" height="28" rx="6"/><rect x="106" y="34" width="28" height="28" rx="6"/><rect x="142" y="34" width="28" height="28" rx="6"/><rect x="178" y="34" width="28" height="28" rx="6"/><rect x="214" y="34" width="28" height="28" rx="6"/><rect x="250" y="34" width="28" height="28" rx="6"/><rect x="286" y="34" width="28" height="28" rx="6"/><rect x="322" y="34" width="28" height="28" rx="6"/>
          <rect x="70" y="78" width="28" height="28" rx="6"/><rect x="106" y="78" width="28" height="28" rx="6"/><rect x="142" y="78" width="28" height="28" rx="6"/><rect x="178" y="78" width="28" height="28" rx="6"/><rect x="214" y="78" width="28" height="28" rx="6"/><rect x="250" y="78" width="28" height="28" rx="6"/><rect x="286" y="78" width="28" height="28" rx="6"/><rect x="322" y="78" width="28" height="28" rx="6"/>
          <rect x="70" y="122" width="28" height="28" rx="6"/><rect x="106" y="122" width="28" height="28" rx="6"/><rect x="142" y="122" width="28" height="28" rx="6"/><rect x="178" y="122" width="28" height="28" rx="6"/><rect x="214" y="122" width="28" height="28" rx="6"/><rect x="250" y="122" width="28" height="28" rx="6"/><rect x="286" y="122" width="28" height="28" rx="6"/><rect x="322" y="122" width="28" height="28" rx="6"/>
        </g>
      </g>
      <path class="g-line" d="M362 34v112m-5-8 5 8 5-8"/>
      <text class="g-note" x="368" y="94" transform="rotate(90 368 94)" text-anchor="middle">time</text>
    </svg>`,
  spill: `
    <svg viewBox="0 0 380 170" role="img" aria-label="A task's memory share fills up and the rest goes to disk">
      <text class="g-label" x="6" y="16">One task’s share of memory</text>
      <rect class="g-box" x="6" y="26" width="180" height="120" rx="12"/>
      <rect class="g-fill" x="12" y="50" width="168" height="90" rx="8"/>
      <text class="g-label" x="96" y="100" text-anchor="middle">full</text>
      <g data-k="spill">
        <path class="g-line g-arrow" d="M186 86h64m-10-8 10 8-10 8"/>
        <text class="g-label" x="218" y="72" text-anchor="middle">spill</text>
      </g>
      <g data-k="spill">
        <ellipse class="g-box" cx="312" cy="50" rx="52" ry="14"/>
        <path class="g-box" d="M260 50v76c0 8 23 14 52 14s52-6 52-14V50c0 8-23 14-52 14s-52-6-52-14z"/>
        <text class="g-label" x="312" y="104" text-anchor="middle">Disk</text>
      </g>
      <text class="g-note" x="190" y="164" text-anchor="middle">Slower, but the job keeps going.</text>
    </svg>`,
  calculator: `
    <svg viewBox="0 0 380 170" role="img" aria-label="The same node filled two ways: by memory only, and by memory and cores">
      <g data-k="calculator default">
        <text class="g-label" x="6" y="14">Memory only</text>
        <rect class="g-box" x="6" y="22" width="178" height="112" rx="12"/>
        <text class="g-note" x="16" y="38">Node: 4 cores</text>
        <rect class="g-box" x="16" y="46" width="50" height="50" rx="7"/><rect class="g-chip" x="24" y="76" width="12" height="12" rx="3"/><rect class="g-chip" x="42" y="76" width="12" height="12" rx="3"/>
        <rect class="g-box" x="70" y="46" width="50" height="50" rx="7"/><rect class="g-chip" x="78" y="76" width="12" height="12" rx="3"/><rect class="g-chip" x="96" y="76" width="12" height="12" rx="3"/>
        <rect class="g-box g-over" x="124" y="46" width="50" height="50" rx="7"/><rect class="g-chip g-over" x="132" y="76" width="12" height="12" rx="3"/><rect class="g-chip g-over" x="150" y="76" width="12" height="12" rx="3"/>
        <text class="g-note" x="24" y="62">exec</text><text class="g-note" x="78" y="62">exec</text><text class="g-note" x="132" y="62">exec</text>
        <text class="g-note" x="16" y="114">memory full</text>
        <text class="g-note" x="16" y="127">6 tasks on 4 cores</text>
      </g>
      <g data-k="calculator dominant">
        <text class="g-label" x="196" y="14">Memory and cores</text>
        <rect class="g-box" x="196" y="22" width="178" height="112" rx="12"/>
        <text class="g-note" x="206" y="38">Node: 4 cores</text>
        <rect class="g-box" x="206" y="46" width="50" height="50" rx="7"/><rect class="g-chip" x="214" y="76" width="12" height="12" rx="3"/><rect class="g-chip" x="232" y="76" width="12" height="12" rx="3"/>
        <rect class="g-box" x="260" y="46" width="50" height="50" rx="7"/><rect class="g-chip" x="268" y="76" width="12" height="12" rx="3"/><rect class="g-chip" x="286" y="76" width="12" height="12" rx="3"/>
        <rect class="g-dash" x="314" y="46" width="50" height="50" rx="7"/>
        <text class="g-note" x="214" y="62">exec</text><text class="g-note" x="268" y="62">exec</text><text class="g-note" x="339" y="75" text-anchor="middle">memory</text><text class="g-note" x="339" y="88" text-anchor="middle">left</text>
        <text class="g-note" x="206" y="114">cores full</text>
        <text class="g-note" x="206" y="127">4 tasks on 4 cores</text>
      </g>
      <text class="g-note" x="190" y="158" text-anchor="middle">Same node, same executors of 2 cores each. Only the counting differs.</text>
    </svg>`,
  scaling: `
    <svg viewBox="0 0 380 170" role="img" aria-label="The number of executors rising with work and falling when idle">
      <text class="g-label" x="6" y="16">Executors in use, over the life of a job</text>
      <path class="g-line" d="M20 150h350"/>
      <path class="g-dash" d="M20 34h350"/>
      <text class="g-note" x="370" y="28" text-anchor="end">the most you allow</text>
      <g class="g-bars" data-k="scaling">
        <rect x="28" y="128" width="26" height="22" rx="4"/><rect x="64" y="96" width="26" height="54" rx="4"/><rect x="100" y="58" width="26" height="92" rx="4"/><rect x="136" y="34" width="26" height="116" rx="4"/><rect x="172" y="34" width="26" height="116" rx="4"/><rect x="208" y="34" width="26" height="116" rx="4"/><rect x="244" y="70" width="26" height="80" rx="4"/><rect x="280" y="108" width="26" height="42" rx="4"/><rect x="316" y="134" width="26" height="16" rx="4"/>
      </g>
      <text class="g-note" x="64" y="166">work queues up</text>
      <text class="g-note" x="342" y="166" text-anchor="end">executors sit idle</text>
    </svg>`,
};

/**
 * @param {Actions} actions
 * @returns {{ el: HTMLDialogElement, open: (id: string) => void, update: (model: Model) => void }}
 */
export function createGlossary(actions) {
  const title = h('h2', { id: 'glossary-title' });
  const plain = h('p', { class: 'glossary-plain' });
  const more = h('p', { class: 'glossary-more' });
  const picture = h('div', { class: 'glossary-picture' });
  const hereValue = h('strong');
  const hereLabel = h('span', { class: 'glossary-here-label' });
  const show = h('button', { type: 'button', class: 'text-button' }, 'Show it in the picture');
  const adviceHead = h('h3', { class: 'section-label' });
  const adviceText = h('p');
  const adviceBlock = h('div', { class: 'glossary-advice', hidden: true }, adviceHead, adviceText);
  const here = h(
    'div',
    { class: 'glossary-here' },
    h('div', { class: 'glossary-here-text' }, h('span', { class: 'section-label', text: 'In your layout' }), hereLabel, hereValue),
    show,
  );
  const related = h('div', { class: 'term-chips' });
  const relatedBlock = h('div', { class: 'glossary-block' }, h('h3', { class: 'section-label', text: 'Goes with' }), related);
  const sources = h('div');
  const sourcesBlock = h('details', { class: 'why' }, h('summary', null, 'Where this comes from', icon('chevron')), sources);
  const all = h('div', { class: 'term-chips' });
  const el = h(
    'dialog',
    { class: 'dialog glossary-dialog', 'aria-labelledby': 'glossary-title' },
    h(
      'header',
      { class: 'dialog-head' },
      title,
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.close() }, icon('close')),
    ),
    h(
      'div',
      { class: 'glossary-body' },
      h('div', { class: 'glossary-text' }, plain, more, here, adviceBlock, relatedBlock, sourcesBlock),
      picture,
    ),
    h('footer', { class: 'glossary-all' }, h('h3', { class: 'section-label', text: 'All terms' }), all),
  );
  el.addEventListener('click', (event) => {
    if (event.target === el) el.close();
  });

  /** @param {string} id */
  const chip = (id) => {
    const term = termFor(id);
    return h('button', { type: 'button', class: 'term-chip', dataset: { term: id }, text: term?.name ?? id });
  };
  all.replaceChildren(...TERMS.map((term) => chip(term.id)));

  /** @type {Model | null} */
  let model = null;
  let current = '';

  /** @param {string} id */
  const draw = (id) => {
    const term = termFor(id);
    if (!term) return;
    current = id;
    title.textContent = term.name;
    plain.textContent = term.plain;
    more.textContent = term.more;
    // The diagrams are fixed strings written above, never user text.
    picture.innerHTML = DIAGRAMS[term.diagram];
    for (const piece of Array.from(picture.querySelectorAll('[data-k]'))) {
      piece.classList.toggle('g-hot', (piece.getAttribute('data-k') ?? '').split(' ').includes(term.hot));
    }
    related.replaceChildren(...term.related.map(chip));
    relatedBlock.hidden = term.related.length === 0;
    sources.replaceChildren(sourceList(term.sources));
    sourcesBlock.removeAttribute('open');
    for (const item of Array.from(all.children)) {
      item.classList.toggle('is-current', /** @type {HTMLElement} */ (item).dataset.term === id);
    }
    const part = term.part;
    const described = part && model ? describePart(part, model.now) : null;
    // A few terms have a number of their own that says more than the part they sit in.
    const workload = model?.now.result.workload;
    /** @type {Record<string, { title: string, value: string } | undefined>} */
    const own = workload
      ? /** @type {Record<string, { title: string, value: string } | undefined>} */ ({
          rounds: { title: `To read ${size(workload.dataMb)}`, value: `${plural(workload.scanRounds, 'round')} of tasks` },
          partition: { title: `To read ${size(workload.dataMb)}`, value: `${plural(workload.readPartitions, 'partition')} of ${size(workload.splitMb)}` },
          skew: { title: 'Largest partition after a shuffle', value: `${int(model?.now.inputs.skew ?? 1)}× a typical one` },
        })
      : {};
    // The calculator card also says which way of counting suits the workload entered, and why.
    const advice = id === 'resource-calculator' && model ? calculatorAdvice(model.now.result) : null;
    adviceBlock.hidden = !advice;
    if (advice) {
      adviceHead.textContent = `For your workload: ${advice.headline.toLowerCase()}`;
      adviceText.textContent = `${advice.why} ${advice.effect} ${advice.limit} ${advice.how}`;
      adviceBlock.classList.toggle('is-ok', advice.matches);
      own[id] = {
        title: 'Your cluster counts',
        value: `${CALCULATOR_NAMES[advice.current]}${advice.matches ? '' : ` · suggested: ${CALCULATOR_NAMES[advice.pick].toLowerCase()}`}`,
      };
      for (const piece of Array.from(picture.querySelectorAll('[data-k]'))) {
        piece.classList.toggle('g-hot', (piece.getAttribute('data-k') ?? '').split(' ').includes(advice.current));
      }
    }
    const info = described ? own[id] ?? described : null;
    here.hidden = !info;
    if (info && part) {
      hereLabel.textContent = info.title;
      hereValue.textContent = info.value;
      show.onclick = () => {
        el.close();
        actions.selectPart(part);
        actions.setUi({ pane: 'picture' });
      };
    }
  };

  return {
    el,
    open(id) {
      if (!termFor(id)) return;
      draw(id);
      if (!el.open) el.showModal();
      el.scrollTop = 0;
    },
    update(next) {
      model = next;
      if (el.open && current) draw(current);
    },
  };
}
