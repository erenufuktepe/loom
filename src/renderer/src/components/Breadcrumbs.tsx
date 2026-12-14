import type { ReactNode } from 'react'
import type { CompareScope } from '@shared/models'
import { useLoom } from '../state/store'
import { FileGlyph } from './FileGlyph'

/** VS Code's breadcrumbs under the tabs: the job or project, then each folder down to the file. */
export function Breadcrumbs({ scope, path, children }: { scope: CompareScope; path: string; children?: ReactNode }) {
  const root = useLoom((s) =>
    scope.kind === 'project' ? s.projects.find((p) => p.id === scope.id)?.name : s.jobs[scope.id]?.worktree?.branch,
  )
  const parts = path.split('/')
  return (
    <div className="breadcrumbs">
      <ol>
        {root && <li>{root}</li>}
        {parts.map((part, index) => (
          <li key={index} className={index === parts.length - 1 ? 'leaf' : undefined}>
            {index === parts.length - 1 && <FileGlyph path={path} />}
            {part}
          </li>
        ))}
      </ol>
      {children && <div className="breadcrumb-actions">{children}</div>}
    </div>
  )
}
