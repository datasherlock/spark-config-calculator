// @ts-check
/** Text formatting helpers. Pure. "GB" and "MB" mean GiB and MiB, as Spark's g and m suffixes do. */

const INT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** @param {number} n */
export function int(n) {
  return INT.format(Math.round(n));
}

/**
 * @param {number} n
 * @param {number} digits
 */
export function trim(n, digits = 1) {
  return String(Number(n.toFixed(digits)));
}

/**
 * Human size: "896 MB", "10.7 GB", "1.5 TB".
 * @param {number} mb
 */
export function size(mb) {
  if (mb >= 1024 * 1024) return `${trim(mb / (1024 * 1024), 2)} TB`;
  if (mb >= 1024) return `${trim(mb / 1024, mb >= 10240 ? 1 : 2)} GB`;
  return `${int(mb)} MB`;
}

/**
 * Exact size for sentences that show arithmetic: always whole MB with separators.
 * @param {number} mb
 */
export function mbExact(mb) {
  return `${int(mb)} MB`;
}

/**
 * JVM memory string: 4096 -> "4g", 10922 -> "10922m".
 * @param {number} mb
 */
export function jvmMemory(mb) {
  const whole = Math.round(mb);
  return whole >= 1024 && whole % 1024 === 0 ? `${whole / 1024}g` : `${whole}m`;
}

/**
 * @param {number} part
 * @param {number} whole
 */
export function percent(part, whole) {
  if (whole <= 0) return '0%';
  return `${Math.round((part / whole) * 100)}%`;
}

/**
 * @param {number} n
 * @param {string} one
 * @param {string} [many]
 */
export function plural(n, one, many) {
  return `${int(n)} ${n === 1 ? one : many ?? `${one}s`}`;
}

/**
 * A length of time in the unit a person would use: "45 s", "26 min", "3.2 h".
 * @param {number} seconds
 */
export function duration(seconds) {
  if (seconds < 90) return `${int(seconds)} s`;
  if (seconds < 5400) return `${int(seconds / 60)} min`;
  return `${trim(seconds / 3600, 1)} h`;
}
