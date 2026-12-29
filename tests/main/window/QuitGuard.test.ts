import { beforeEach, describe, expect, it } from 'vitest'
import { QuitGuard, quitQuestion } from '../../../src/main/window/QuitGuard'

const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('QuitGuard', () => {
  let working: number
  let now: number
  let quits: number
  let answers: ((sure: boolean) => void)[]
  let guard: QuitGuard

  beforeEach(() => {
    working = 2
    now = 1_000_000
    quits = 0
    answers = []
    guard = new QuitGuard({
      working: () => working,
      confirm: () => new Promise((resolve) => answers.push(resolve)),
      quit: () => quits++,
      now: () => now,
    })
  })

  it('lets go at once when nothing is working', () => {
    working = 0
    expect(guard.allows()).toBe(true)
    expect(answers).toHaveLength(0)
  })

  it('asks once, stays on a no and quits on a yes', async () => {
    expect(guard.allows()).toBe(false)
    expect(guard.allows()).toBe(false)
    expect(answers).toHaveLength(1)
    answers[0]!(false)
    await settled()
    expect(quits).toBe(0)

    expect(guard.allows()).toBe(false)
    answers[1]!(true)
    await settled()
    expect(quits).toBe(1)
    // Quitting closes the window next, which isn't asked about again.
    expect(guard.allows()).toBe(true)
  })

  it("never holds up a shutdown, but asks again after one you cancelled", () => {
    guard.systemEnding()
    expect(guard.allows()).toBe(true)
    now += 60_000
    expect(guard.allows()).toBe(false)
  })

  it('counts the jobs in its question', () => {
    expect(quitQuestion(1).message).toBe('1 job is working. Quit anyway?')
    expect(quitQuestion(2).message).toBe('2 jobs are working. Quit anyway?')
  })
})
