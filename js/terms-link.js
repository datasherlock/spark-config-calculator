// @ts-check
/** Turns the Spark terms in a piece of text into buttons that open their explanation. */
import { splitTerms } from './glossary.js';

/**
 * @param {string} text
 * @param {Set<string>} seen  terms already linked nearby; a term is linked once
 * @returns {Node[]}
 */
function nodesFor(text, seen) {
  return splitTerms(text).map((piece) => {
    if (!piece.term || seen.has(piece.term)) return document.createTextNode(piece.text);
    seen.add(piece.term);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'term';
    button.dataset.term = piece.term;
    button.title = 'What does this mean?';
    button.textContent = piece.text;
    return button;
  });
}

/**
 * @param {string} text
 * @returns {Node[]}
 */
export function linkTerms(text) {
  return nodesFor(text, new Set());
}

/**
 * Sets the text of an element, with terms linked. Does nothing when the text is unchanged.
 * Returns true when it changed.
 * @param {HTMLElement} el
 * @param {string} text
 */
export function setTermText(el, text) {
  if (el.dataset.text === text) return false;
  el.dataset.text = text;
  el.replaceChildren(...linkTerms(text));
  return true;
}

/**
 * Links the terms in text that is already on the page. Text inside links, buttons and code is left alone.
 * A term is linked once per paragraph or list item.
 * @param {Element} root
 */
export function linkTermsIn(root) {
  for (const block of Array.from(root.querySelectorAll('p, li'))) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    /** @type {Text[]} */
    const texts = [];
    while (walker.nextNode()) {
      const node = /** @type {Text} */ (walker.currentNode);
      if (!node.parentElement?.closest('a, button, code')) texts.push(node);
    }
    const seen = new Set();
    for (const node of texts) node.replaceWith(...nodesFor(node.data, seen));
  }
}
