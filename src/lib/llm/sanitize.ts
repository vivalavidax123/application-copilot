export const MAX_JD_TEXT_LENGTH = 15_000;

export interface SanitizedJdResult {
  text: string;
  truncated: boolean;
  originalLength: number;
}

// Disallowed controls for multiline text: everything except TAB (0x09) and LF (0x0a).
const DISALLOWED_MULTILINE_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const ALL_CONTROLS = /[\u0000-\u001f\u007f]/g;

/**
 * Normalises untrusted job-description text: unifies line endings, strips
 * control characters (keeping newlines and tabs), collapses runs of blank
 * lines, trims and caps the length at {@link MAX_JD_TEXT_LENGTH}.
 */
export function sanitizeJdText(raw: string): SanitizedJdResult {
  const originalLength = raw.length;
  let text = raw
    .replace(/\r\n?/g, "\n")
    .replace(DISALLOWED_MULTILINE_CONTROLS, "")
    .replace(/\n(?:[ \t]*\n){2,}/g, "\n\n")
    .trim();

  let truncated = false;
  if (text.length > MAX_JD_TEXT_LENGTH) {
    text = text.slice(0, MAX_JD_TEXT_LENGTH).trimEnd();
    truncated = true;
  }
  return { text, truncated, originalLength };
}

/** Single-line hint cleanup (company, role title). Returns `undefined` when empty. */
export function sanitizeSingleLineHint(raw?: string): string | undefined {
  if (raw === undefined) return undefined;
  const cleaned = raw.replace(ALL_CONTROLS, " ").replace(/\s+/g, " ").trim();
  return cleaned === "" ? undefined : cleaned;
}
