// @ts-check
/**
 * A soft tint on what a change just moved, so the eye finds it. It fades by itself.
 * With reduced motion it is a still tint that clears on the next change.
 */
import { pulse, reducedMotion } from './dom.js';

/** A little longer than the tint in styles.css takes to fade. */
const FADE_MS = 2400;

/** @type {Set<Element>} */
const still = new Set();

/** @param {Element | null | undefined} el */
export function flash(el) {
  if (!el) return;
  if (reducedMotion()) {
    el.classList.add('is-flash-still');
    still.add(el);
  } else {
    pulse(el, 'is-flash');
    // Take the class off when the tint has faded, or it would play again each time the element is shown.
    // A timer, not animationend: an element that is hidden never runs the animation.
    const stamp = String(performance.now());
    /** @type {HTMLElement} */ (el).dataset.flash = stamp;
    window.setTimeout(() => {
      if (/** @type {HTMLElement} */ (el).dataset.flash === stamp) el.classList.remove('is-flash');
    }, FADE_MS);
  }
}

/** Removes the still tints left by the change before this one. */
export function clearFlash() {
  for (const el of still) el.classList.remove('is-flash-still');
  still.clear();
}
