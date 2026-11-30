// Markdown toolbar edits on a textarea's text and selection, kept pure so they are testable.

export type Edit = { text: string; start: number; end: number }

/** Wrap kinds put marks around the selection; line kinds prefix each selected line. */
export const FORMATS = {
  bold: { wrap: ['**', '**'], label: 'Bold', short: 'B' },
  italic: { wrap: ['_', '_'], label: 'Italic', short: 'I' },
  strike: { wrap: ['~~', '~~'], label: 'Strikethrough', short: 'S' },
  code: { wrap: ['`', '`'], label: 'Inline code', short: '<>' },
  h1: { line: '# ', label: 'Heading 1', short: 'H1' },
  h2: { line: '## ', label: 'Heading 2', short: 'H2' },
  h3: { line: '### ', label: 'Heading 3', short: 'H3' },
  bullets: { line: '- ', label: 'Bulleted list', short: '-' },
  numbers: { line: '1. ', label: 'Numbered list', short: '1.' },
  quote: { line: '> ', label: 'Quote', short: '"' },
  codeBlock: { wrap: ['```\n', '\n```'], label: 'Code block', short: '{}' },
  link: { wrap: ['[', '](https://)'], label: 'Link', short: 'Link' },
  image: { wrap: ['![', '](https://)'], label: 'Image', short: 'Img' },
  table: {
    insert: '\n| Column | Column |\n| --- | --- |\n| Cell | Cell |\n',
    label: 'Table',
    short: 'Table',
  },
} as const satisfies Record<
  string,
  { label: string; short: string; wrap?: readonly [string, string]; line?: string; insert?: string }
>

export type Format = keyof typeof FORMATS

export function applyFormat(text: string, start: number, end: number, format: Format): Edit {
  const f: { wrap?: readonly [string, string]; line?: string; insert?: string } = FORMATS[format]
  if (f.insert) {
    const next = text.slice(0, end) + f.insert + text.slice(end)
    const at = end + f.insert.length
    return { text: next, start: at, end: at }
  }
  if (f.wrap) {
    const [open, close] = f.wrap
    const next = text.slice(0, start) + open + text.slice(start, end) + close + text.slice(end)
    return { text: next, start: start + open.length, end: end + open.length }
  }
  // Line formats: prefix every line the selection touches, from the start of its first line.
  const prefix = f.line ?? ''
  const from = text.lastIndexOf('\n', start - 1) + 1
  const lines = text.slice(from, end).split('\n')
  const body = lines.map((l) => prefix + l.replace(/^(#{1,6} |[-*] |\d+\. |> )/, '')).join('\n')
  const next = text.slice(0, from) + body + text.slice(end)
  return { text: next, start: from + prefix.length, end: from + body.length }
}
