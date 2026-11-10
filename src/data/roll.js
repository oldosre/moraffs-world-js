// ROLL.TXT: the character-creation text screens, displayed verbatim from the
// player's file.  Lines 0-11 introduction, 12-23 race choice, 24-39 classes.
export function parseRoll(buf) {
  const text = new TextDecoder('latin1').decode(buf);
  const lines = text.split(/\r?\n/);
  const classes = [];
  for (const l of lines.slice(24, 40)) {
    const m = /^\s*([1-7])\)\s*([A-Z][A-Z ]*?)\s*[:\-,.]/.exec(l);
    if (m) classes[Number(m[1]) - 1] = m[2].trim();
  }
  return { lines, classes };
}
