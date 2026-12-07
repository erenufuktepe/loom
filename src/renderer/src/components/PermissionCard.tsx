import type { PermissionRequest } from '@shared/models'
import { useLoom } from '../state/store'

export function PermissionCard({ request }: { request: PermissionRequest }) {
  const respond = useLoom((s) => s.respond)
  return (
    <div className="permission" role="alertdialog" aria-label={`Allow ${request.toolName}?`}>
      <div className="permission-head">
        <strong>{request.title ?? `Allow ${request.toolName}?`}</strong>
        {request.description && <span className="muted">{request.description}</span>}
      </div>
      <pre className="tool-io">{JSON.stringify(request.input, null, 2)}</pre>
      <div className="row">
        <button className="primary" onClick={() => void respond(request.id, 'allow')}>
          Allow
        </button>
        <button onClick={() => void respond(request.id, 'allow-session')} title={`Allow ${request.toolName} for the rest of this job`}>
          Allow {request.toolName} for this job
        </button>
        <button className="danger" onClick={() => void respond(request.id, 'deny')}>
          Deny
        </button>
      </div>
    </div>
  )
}
