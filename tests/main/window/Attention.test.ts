import { expect, it } from 'vitest'
import { Attention } from '../../../src/main/window/Attention'

it('counts the jobs with open approvals and says when another one starts needing you', () => {
  const seen: [number, boolean][] = []
  const attention = new Attention((count, more) => seen.push([count, more]))
  const ask = (id: string, jobId: string) =>
    attention.apply({ type: 'permission', request: { id, jobId, toolName: 'Bash', input: {} } })
  const answer = (requestId: string) => attention.apply({ type: 'permission-resolved', requestId })
  ask('1', 'a')
  // A second request of the same job changes nothing.
  ask('2', 'a')
  ask('3', 'b')
  attention.apply({ type: 'delta', jobId: 'a', text: 'x' })
  answer('1')
  answer('3')
  answer('2')
  expect(seen).toEqual([
    [1, true],
    [2, true],
    [1, false],
    [0, false],
  ])
})
