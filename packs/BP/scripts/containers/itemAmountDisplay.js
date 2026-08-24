/** Number of character positions available on one Drawer amount display. */
export const ITEM_AMOUNT_DISPLAY_LENGTH = 6;

/** Value used by an entity property to hide one display position. */
export const ITEM_AMOUNT_DISPLAY_EMPTY = -1;

/**
 * Numeric entity-property value assigned to every supported display symbol.
 *
 * Digits intentionally keep their numeric value. Additional symbols occupy
 * the values immediately above the decimal digit range so each display
 * position needs only one synchronized integer property.
 */
export const ITEM_AMOUNT_DISPLAY_SYMBOLS = Object.freeze({
  ".": 10,
  k: 11,
  M: 12,
  B: 13
});

/** Entity properties used by the six primary Drawer display positions. */
export const ITEM_AMOUNT_DISPLAY_PROPERTIES = Object.freeze(
  Array.from(
    { length: ITEM_AMOUNT_DISPLAY_LENGTH },
    (_, index) => `better_containers:amount_digit_${index + 1}`
  )
);

const COMPACT_SUFFIXES = Object.freeze([
  Object.freeze({ divisor: 1_000, symbol: "k" }),
  Object.freeze({ divisor: 1_000_000, symbol: "M" }),
  Object.freeze({ divisor: 1_000_000_000, symbol: "B" })
]);

/**
 * Removes insignificant decimal zeroes from a fixed-point number.
 *
 * @param {string} value Fixed-point decimal string.
 * @returns {string}
 */
function trimDecimalZeroes(value) {
  if (!value.includes(".")) return value;
  return value.replace(/0+$/u, "").replace(/\.$/u, "");
}

/**
 * Formats a non-negative item amount into at most six display characters.
 *
 * Exact values are used below one thousand. Larger values use the greatest
 * applicable `k`, `M`, or `B` suffix and as many decimal places as fit. Values
 * that round to the next magnitude are promoted, so `999999` becomes `1M`
 * instead of `1000k`.
 *
 * @param {number} amount Item amount to format.
 * @returns {string} Compact amount suitable for the Drawer model.
 */
export function formatItemAmount(amount) {
  const normalized = Math.max(0, Math.floor(Number(amount) || 0));
  if (normalized < 1_000) return String(normalized);

  let suffixIndex = 0;
  while (
    suffixIndex + 1 < COMPACT_SUFFIXES.length
    && normalized >= COMPACT_SUFFIXES[suffixIndex + 1].divisor
  ) {
    suffixIndex++;
  }

  for (let index = suffixIndex; index < COMPACT_SUFFIXES.length; index++) {
    const { divisor, symbol } = COMPACT_SUFFIXES[index];
    const scaled = normalized / divisor;
    const integerDigits = Math.floor(Math.log10(scaled)) + 1;
    const decimals = Math.min(
      2,
      Math.max(0, ITEM_AMOUNT_DISPLAY_LENGTH - symbol.length - integerDigits - 1)
    );
    const rounded = Number(scaled.toFixed(decimals));

    if (rounded >= 1_000 && index + 1 < COMPACT_SUFFIXES.length) continue;
    return `${trimDecimalZeroes(rounded.toFixed(decimals))}${symbol}`;
  }

  return String(normalized).slice(0, ITEM_AMOUNT_DISPLAY_LENGTH);
}

/**
 * Converts a compact amount into centered entity-property values.
 *
 * @param {number} amount Item amount to encode.
 * @returns {number[]} Six values in the range -1 through 13.
 */
export function encodeItemAmountDisplay(amount) {
  const text = amount > 0 ? formatItemAmount(amount) : "";
  const values = Array(ITEM_AMOUNT_DISPLAY_LENGTH).fill(ITEM_AMOUNT_DISPLAY_EMPTY);
  const offset = Math.floor((ITEM_AMOUNT_DISPLAY_LENGTH - text.length) / 2);

  for (let index = 0; index < text.length && index < ITEM_AMOUNT_DISPLAY_LENGTH; index++) {
    const character = text[index];
    const digit = character >= "0" && character <= "9" ? Number(character) : undefined;
    values[offset + index] = digit ?? ITEM_AMOUNT_DISPLAY_SYMBOLS[character]
      ?? ITEM_AMOUNT_DISPLAY_EMPTY;
  }

  return values;
}
