/** Characters a terminal draws two cells wide: East Asian scripts, full-width forms and emoji. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u
/** Marks drawn on the character before them. */
const ZERO = /[\p{Mn}\p{Me}\ufe00-\ufe0f]/u
const PLAIN = /^[\x20-\x7e]*$/

const widthOfChar = (char: string): number => (ZERO.test(char) ? 0 : WIDE.test(char) ? 2 : 1)

/** The terminal cells a line of text takes. */
export const textWidth = (text: string): number => (PLAIN.test(text) ? text.length : [...text].reduce((sum, char) => sum + widthOfChar(char), 0))

/** A line in pieces of at most `width` cells, never splitting a character. */
export const wrapText = (text: string, width: number): readonly string[] => {
  if (PLAIN.test(text)) return Array.from({ length: Math.max(1, Math.ceil(text.length / width)) }, (_, index) => text.slice(index * width, (index + 1) * width))
  const lines: string[] = []
  let line = ''
  let used = 0
  for (const char of text) {
    const cells = widthOfChar(char)
    if (used + cells > width && line !== '') {
      lines.push(line)
      line = ''
      used = 0
    }
    line += char
    used += cells
  }
  return [...lines, line]
}
