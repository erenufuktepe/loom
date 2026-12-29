import { useState, type ReactNode } from 'react'
import { cardTitle, crewFigures, type AgentRun } from '../state/agents'
import { formatDuration } from '../state/jobLabel'
import { useTheme } from '../state/theme'
import { useNow } from '../state/useNow'
import { CheckIcon, CloseIcon, CollapseIcon } from './Icons'
import { Markdown } from './Markdown'
import { AgentCrew } from './theme/AgentCrew'

/** Steps shown under a running subagent; the full list is in its details once it ends. */
const LIVE_STEPS = 3
const REPORT_LIMIT = 8000
/** Width of the crew per figure, at the card's height. */
const FIGURE_WIDTH = 64

const MARKS: Record<AgentRun['state'], ReactNode> = {
  running: <span className="dot dot-running" />,
  done: <CheckIcon size={14} />,
  failed: <CloseIcon size={14} />,
  stopped: <CollapseIcon size={14} />,
  unknown: <span className="dot" />,
}

/** The subagents Claude started in one turn: a figure per running one, then a row each. */
export function AgentCard({ runs }: { runs: AgentRun[] }) {
  const themed = useTheme((s) => s.theme !== 'modern')
  const running = runs.filter((run) => run.state === 'running').length
  const { figures, more } = crewFigures(running)
  const done = runs.filter((run) => run.state === 'done').length
  // The rows have a dot each already, so only a theme's figures add something.
  const crew = themed && figures > 0
  return (
    <section className="agent-card">
      <header className="agent-card-head">
        {crew && <AgentCrew count={figures} width={figures * FIGURE_WIDTH} height={56} />}
        {crew && more > 0 && <span className="muted">+{more}</span>}
        <span className="agent-card-title">{cardTitle(runs)}</span>
        {running > 0 && done > 0 && <span className="muted">{done} done</span>}
      </header>
      {runs.map((run) => (
        <AgentRow key={run.id} run={run} />
      ))}
    </section>
  )
}

function AgentRow({ run }: { run: AgentRun }) {
  const running = run.state === 'running'
  // Rows mount as the subagent starts, so the mount time is when it started running.
  const [startedAt] = useState(() => Date.now())
  const now = useNow(running)
  const time = run.durationMs !== null ? formatDuration(run.durationMs) : running ? formatDuration(now - startedAt) : null
  const meta = [
    `${run.toolUses} tool ${run.toolUses === 1 ? 'use' : 'uses'}`,
    time,
    run.state === 'failed' ? 'failed' : run.state === 'stopped' ? 'stopped' : null,
  ].filter(Boolean)
  const steps = running ? run.steps.slice(-LIVE_STEPS) : run.steps
  const report = run.report && run.report.length > REPORT_LIMIT ? `${run.report.slice(0, REPORT_LIMIT)}\n…` : run.report
  const hasBody = steps.length > 0 || Boolean(report)
  const open = running && steps.length > 0
  // A closed row's report is only rendered once you open it.
  const [opened, setOpened] = useState(false)
  return (
    <details className={`agent-row ${run.state}`} open={open}>
      <summary onClick={() => setOpened(true)}>
        <span className="agent-mark" aria-hidden>
          {MARKS[run.state]}
        </span>
        <span className="agent-type">{run.type}</span>
        <span className="agent-desc">{run.description || 'Subagent'}</span>
        <span className="agent-meta">{meta.join(' · ')}</span>
      </summary>
      {hasBody && (open || opened) && (
        <div className="agent-body">
          {steps.length > 0 && (
            <ol className="agent-steps">
              {running && run.steps.length > steps.length && <li className="muted">… {run.steps.length - steps.length} earlier</li>}
              {steps.map((step, index) => (
                <li key={index} className={running && index === steps.length - 1 ? 'latest' : undefined}>
                  {step.name} <span className="muted">{step.summary}</span>
                </li>
              ))}
            </ol>
          )}
          {report && !running && (
            <div className="agent-report markdown">
              <Markdown text={report} />
            </div>
          )}
        </div>
      )}
    </details>
  )
}
