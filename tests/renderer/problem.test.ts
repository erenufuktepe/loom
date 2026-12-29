import { describe, expect, it } from 'vitest'
import { mainCallProblem, useProblem, watchProblems } from '../../src/renderer/src/state/problem'

describe('problem notice', () => {
  it("reads a failed main call's reason, and ignores other errors", () => {
    expect(mainCallProblem(new Error("Error invoking remote method 'jobs.stop': Error: Job not found"))).toBe('Job not found')
    expect(mainCallProblem(new Error('x is not a function'))).toBeNull()
  })

  it('shows failures nobody handled', () => {
    let listener: ((event: { reason: unknown }) => void) | undefined
    watchProblems({ addEventListener: (_type: string, added: never) => (listener = added) } as never)
    listener!({ reason: new Error("Error invoking remote method 'hosts.start': Error: No quota") })
    expect(useProblem.getState().message).toBe('No quota')
    useProblem.getState().dismiss()
    listener!({ reason: new Error('library noise') })
    expect(useProblem.getState().message).toBeNull()
  })
})
