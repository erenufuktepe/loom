import { useState } from 'react'
import type { ToolBody as Body, ToolField, ToolView } from '../state/toolView'
import type { DiffLine } from '../state/lineDiff'
import { Markdown } from './Markdown'

/** Lines of a new file shown before you ask for the rest. */
const FILE_LINES = 12
/** An edit bigger than this is cut too, a bit more generously: both sides count. */
const DIFF_LINES = 40

const SIGNS: Record<DiffLine['kind'], string> = { same: ' ', removed: '-', added: '+', gap: '⋯' }

/** What a tool call was asked to do: the command, the change, the file or the plan, then whatever else it was given. */
export function ToolDetails({ view, input }: { view: ToolView; input: unknown }) {
  return (
    <>
      {view.body && <BodyView body={view.body} />}
      {view.fields.length > 0 && <Fields fields={view.fields} />}
      {!view.known && view.fields.length > 0 && <RawInput input={input} />}
    </>
  )
}

function BodyView({ body }: { body: Body }) {
  switch (body.kind) {
    case 'command':
      return <pre className="tool-code">{body.command}</pre>
    case 'line':
      return <pre className="tool-code">{body.text}</pre>
    case 'markdown':
      return (
        <div className="tool-plan markdown">
          <Markdown text={body.text} />
        </div>
      )
    case 'diff':
      return <DiffView path={body.path} edits={body.edits} />
    case 'file':
      return <FileView path={body.path} text={body.text} />
  }
}

function DiffView({ path, edits }: { path: string; edits: DiffLine[][] }) {
  // Edits of one file apart from each other read like the unchanged lines between them.
  const lines = edits.flatMap((edit, index): DiffLine[] => (index > 0 ? [{ kind: 'gap', text: '' }, ...edit] : edit))
  const [all, setAll] = useState(false)
  const shown = all ? lines : lines.slice(0, DIFF_LINES)
  return (
    <figure className="tool-file">
      <figcaption>{path}</figcaption>
      <pre className="tool-diff">
        {shown.map((line, index) => (
          <span key={index} className={`diff-line ${line.kind}`}>
            <span className="diff-sign">{SIGNS[line.kind]}</span>
            <span>{line.text || ' '}</span>
          </span>
        ))}
      </pre>
      {!all && <ShowAll total={lines.length} shown={shown.length} onShow={() => setAll(true)} />}
    </figure>
  )
}

function FileView({ path, text }: { path: string; text: string }) {
  const lines = text.replace(/\n$/, '').split('\n')
  const [all, setAll] = useState(false)
  const shown = all ? lines : lines.slice(0, FILE_LINES)
  return (
    <figure className="tool-file">
      <figcaption>{path}</figcaption>
      <pre>{shown.join('\n') || ' '}</pre>
      {!all && <ShowAll total={lines.length} shown={shown.length} onShow={() => setAll(true)} />}
    </figure>
  )
}

function ShowAll({ total, shown, onShow }: { total: number; shown: number; onShow(): void }) {
  if (total <= shown) return null
  return (
    <button className="tool-more" onClick={onShow}>
      Show all {total} lines
    </button>
  )
}

function Fields({ fields }: { fields: ToolField[] }) {
  return (
    <dl className="tool-fields">
      {fields.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function RawInput({ input }: { input: unknown }) {
  const [opened, setOpened] = useState(false)
  return (
    <details className="tool-raw">
      <summary onClick={() => setOpened(true)}>Raw input</summary>
      {opened && <pre className="tool-code">{JSON.stringify(input, null, 2)}</pre>}
    </details>
  )
}
