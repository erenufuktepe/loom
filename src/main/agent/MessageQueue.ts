/** An async iterable you can push into: feeds user turns to a streaming-input query. */
export class MessageQueue<T> implements AsyncIterable<T> {
  private readonly buffered: T[] = []
  private readonly waiting: ((result: IteratorResult<T>) => void)[] = []
  private closed = false

  push(item: T): void {
    if (this.closed) throw new Error('MessageQueue is closed')
    const waiter = this.waiting.shift()
    if (waiter) waiter({ value: item, done: false })
    else this.buffered.push(item)
  }

  close(): void {
    this.closed = true
    for (const waiter of this.waiting.splice(0)) waiter({ value: undefined, done: true })
  }

  get isClosed(): boolean {
    return this.closed
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.buffered.length > 0) return Promise.resolve({ value: this.buffered.shift()!, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => this.waiting.push(resolve))
      },
    }
  }
}
