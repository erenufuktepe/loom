import { createServer, type Server } from 'node:http'

const PAGE = (message: string) =>
  `<!doctype html><meta charset="utf-8"><title>Loom</title>` +
  `<body style="font:16px system-ui;background:#14161a;color:#e4e6ea;display:grid;place-items:center;height:100vh;margin:0">` +
  `<p>${message}</p></body>`

/**
 * Listens on localhost for the OAuth redirect and hands back the authorization
 * code. The state must match the one sent, so a stray request can't finish a sign-in.
 */
export class OAuthCallbackServer {
  private server: Server | null = null
  private abort: ((error: Error) => void) | null = null

  constructor(
    readonly port: number,
    private readonly path = '/oauth/callback',
  ) {}

  get redirectUrl(): string {
    return `http://localhost:${this.port}${this.path}`
  }

  /**
   * Starts listening and resolves with the code once the browser comes back.
   * `expectedState` is read per request: the state is only created after listening starts.
   */
  waitForCode(expectedState: () => string | undefined, timeoutMs = 5 * 60_000): Promise<string> {
    this.cancel()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Sign-in timed out')), timeoutMs)
      const finish = (error: Error | null, code?: string) => {
        clearTimeout(timer)
        this.abort = null
        // Also drop keep-alive connections, or the browser's next request would reach this old handler.
        this.server?.close()
        this.server?.closeAllConnections()
        this.server = null
        if (error) reject(error)
        else resolve(code!)
      }
      this.abort = (error) => finish(error)

      this.server = createServer((request, response) => {
        // Null for a target like `//`, which any page or program on this computer can send.
        const url = URL.parse(request.url ?? '/', this.redirectUrl)
        if (url?.pathname !== this.path) {
          response.writeHead(404).end()
          return
        }
        const state = expectedState()
        if (!state || url.searchParams.get('state') !== state) {
          response.writeHead(400, { 'Content-Type': 'text/html' }).end(PAGE('This sign-in link is not for Loom.'))
          return
        }
        const code = url.searchParams.get('code')
        const failure = url.searchParams.get('error_description') ?? url.searchParams.get('error')
        if (failure || !code) {
          response.writeHead(400, { 'Content-Type': 'text/html' }).end(PAGE('Sign-in failed. You can close this tab.'))
          finish(new Error(failure ?? 'No authorization code in the redirect'))
          return
        }
        response
          .writeHead(200, { 'Content-Type': 'text/html' })
          .end(PAGE('Signed in to Jira. You can close this tab and go back to Loom.'))
        finish(null, code)
      })
      this.server.on('error', (error: NodeJS.ErrnoException) =>
        finish(
          error.code === 'EADDRINUSE'
            ? new Error(`Port ${this.port} is busy, so Loom can't receive the sign-in. Close whatever uses it and retry.`)
            : error,
        ),
      )
      this.server.listen(this.port, 'localhost')
    })
  }

  /** Stops waiting; the pending waitForCode rejects. */
  cancel(reason = 'Sign-in cancelled'): void {
    this.abort?.(new Error(reason))
  }
}
