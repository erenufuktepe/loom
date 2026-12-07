import { describe, expect, it } from 'vitest'
import { MessageQueue } from '../../../src/main/agent/MessageQueue'

describe('MessageQueue', () => {
  it('yields items pushed before and after the reader starts, then ends on close', async () => {
    const queue = new MessageQueue<number>()
    queue.push(1)
    const seen: number[] = []
    const reading = (async () => {
      for await (const item of queue) seen.push(item)
    })()
    queue.push(2)
    queue.push(3)
    queue.close()
    await reading
    expect(seen).toEqual([1, 2, 3])
  })

  it('refuses pushes after close', () => {
    const queue = new MessageQueue<number>()
    queue.close()
    expect(() => queue.push(1)).toThrow('closed')
  })
})
