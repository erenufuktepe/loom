/** A coloured mark for the file type, standing in for VS Code's file icons. */
export function FileGlyph({ path }: { path: string }) {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const [label, color] = GLYPHS[extension] ?? ['•', '#8a919c']
  return (
    <span className="file-glyph" style={{ color }} aria-hidden>
      {label}
    </span>
  )
}

const GLYPHS: Record<string, [string, string]> = {
  ts: ['TS', '#3178c6'],
  tsx: ['⚛', '#4fc1ff'],
  js: ['JS', '#cbcb41'],
  jsx: ['⚛', '#4fc1ff'],
  mjs: ['JS', '#cbcb41'],
  cjs: ['JS', '#cbcb41'],
  json: ['{}', '#cbcb41'],
  md: ['M↓', '#519aba'],
  css: ['#', '#519aba'],
  html: ['<>', '#e37933'],
  py: ['py', '#4b8bbe'],
  yml: ['!', '#a074c4'],
  yaml: ['!', '#a074c4'],
  sql: ['db', '#f55385'],
}
