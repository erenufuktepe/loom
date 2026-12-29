import { memo, useState } from 'react'
import { stepPieces, stepsSummary, type Step, type StepState } from '../state/toolSteps'
import { stepTarget, toolName, toolView } from '../state/toolView'
import { Elapsed } from './Elapsed'
import { ChevronIcon, CloseIcon } from './Icons'
import { ToolDetails } from './ToolBody'

const OUTPUT_LIMIT = 8000
/** A command or pattern this long shows whole in its row, at any width. */
const FITS_ROW = 40

const ENDED: Partial<Record<StepState, string>> = { failed: 'Failed', denied: 'Denied', stopped: 'Stopped' }

/** Tool calls in a row: the finished ones folded into a line that says what they did, the rest on their own. */
export const StepRun = memo(
  function StepRun({ steps, root }: { steps: Step[]; root: string | null }) {
    // Opened while on its own: it stays there once it finishes, instead of folding away under you.
    const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set())
    return (
      <div className="steps">
        {stepPieces(steps, kept).map((piece) => {
          if (piece.kind === 'step') {
            const { id } = piece.step.use
            return <StepRow key={id} step={piece.step} root={root} onOpen={() => setKept((ids) => new Set(ids).add(id))} />
          }
          return (
            <details key={piece.steps[0]!.use.id} className="step-group">
              <summary>
                <Chevron />
                <span>{stepsSummary(piece.steps)}</span>
              </summary>
              {piece.steps.map((step) => (
                <StepRow key={step.use.id} step={step} root={root} />
              ))}
            </details>
          )
        })}
      </div>
    )
  },
  (before, after) =>
    before.root === after.root &&
    before.steps.length === after.steps.length &&
    before.steps.every(({ use, result, state }, index) => {
      const next = after.steps[index]!
      return use === next.use && result === next.result && state === next.state
    }),
)

function StepRow({ step, root, onOpen }: { step: Step; root: string | null; onOpen?(): void }) {
  const { use, result, state } = step
  // Rows mount as the call starts, so the mount time is when it started running.
  const [startedAt] = useState(() => Date.now())
  // Input and output are only rendered once you open the row: most never are, and outputs are long.
  const [opened, setOpened] = useState(false)
  const ended = ENDED[state]
  const { label, server } = toolName(use.name)
  return (
    <details className={`tool ${state}`}>
      <summary
        onClick={() => {
          setOpened(true)
          onOpen?.()
        }}
      >
        {state === 'failed' ? (
          <span className="step-mark">
            <CloseIcon size={14} />
          </span>
        ) : (
          <Chevron />
        )}
        <span className="tool-name" title={use.name}>
          {label}
        </span>
        <span className="tool-summary">{stepTarget(use.input, root) || server}</span>
        {ended && <span className="tool-ended">{ended}</span>}
        {state === 'running' && (
          <span className="tool-running">
            Running <Elapsed since={startedAt} />
          </span>
        )}
      </summary>
      {opened && (
        <div className="tool-body">
          <StepDetails step={step} root={root} />
          {result && result.text.trim() !== '' && (
            <pre className="tool-output" aria-label="Output">
              {result.text.length > OUTPUT_LIMIT ? `${result.text.slice(0, OUTPUT_LIMIT)}\n…` : result.text}
            </pre>
          )}
        </div>
      )}
    </details>
  )
}

function StepDetails({ step, root }: { step: Step; root: string | null }) {
  const view = toolView(step.use.name, step.use.input, root)
  const { body } = view
  const line = body?.kind === 'command' ? body.command : body?.kind === 'line' ? body.text : null
  const said = line !== null && line.length <= FITS_ROW && !line.includes('\n')
  return (
    <>
      {view.note && <p className="tool-note">{view.note}</p>}
      <ToolDetails view={said ? { ...view, body: null } : view} input={step.use.input} />
    </>
  )
}

/** Turns when its row opens, in CSS: the row opens without React. */
function Chevron() {
  return (
    <span className="step-mark">
      <ChevronIcon open={false} size={14} />
    </span>
  )
}
