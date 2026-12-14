// Spike: can Loom reach a Coder workspace over `coder ssh --stdio` with ssh2?
//
// Run on a machine with VPN access and a logged-in `coder` CLI:
//   npm i --no-save ssh2 && node scripts/coder-spike.mjs <owner/workspace>
// Example: node scripts/coder-spike.mjs alice/dev
//
// Prints PASS/FAIL per check and exits non-zero if any failed. Paste the output back.
// Never prints tokens or the Coder URL (URLs in CLI output are masked).

import { spawn } from 'node:child_process'
import { Duplex } from 'node:stream'

const HOLD_MS = 5 * 60 * 1000
const target = process.argv[2]

if (!target || !/^[^/\s]+\/[^/\s]+$/.test(target)) {
  console.log('Usage: node scripts/coder-spike.mjs <owner/workspace>')
  console.log('Example: node scripts/coder-spike.mjs alice/dev')
  console.log('Needs the coder CLI (logged in, VPN up) and ssh2: npm i --no-save ssh2')
  process.exit(2)
}

let failures = 0
const mask = (text) => String(text).replace(/https?:\/\/\S+/gi, '<url>').trim()
function pass(n, name, detail) {
  console.log(`PASS ${n}. ${name}${detail ? ` - ${mask(detail)}` : ''}`)
}
function fail(n, name, detail) {
  failures++
  console.log(`FAIL ${n}. ${name}${detail ? ` - ${mask(detail)}` : ''}`)
}

function runCoder(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn('coder', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: e.message })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: e.code === 'ENOENT' ? 'coder CLI not found on PATH' : e.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

async function readWorkspace() {
  const r = await runCoder(['list', '-o', 'json'])
  if (r.code !== 0) throw new Error(r.stderr || r.stdout || `exit ${r.code}`)
  const list = JSON.parse(r.stdout)
  const found = list.find((w) => `${w.owner_name}/${w.name}` === target || w.name === target.split('/')[1])
  if (!found) throw new Error(`workspace not in the list (${list.length} workspaces visible)`)
  return found
}

function agentNames(ws) {
  const resources = ws.latest_build?.resources ?? []
  return resources.flatMap((r) => (r.agents ?? []).map((a) => a.name))
}

function exec(client, command) {
  return new Promise((resolve, reject) => {
    client.exec(command, (err, stream) => {
      if (err) return reject(err)
      let out = ''
      let errOut = ''
      stream.on('data', (d) => (out += d))
      stream.stderr.on('data', (d) => (errOut += d))
      stream.on('close', (code) => resolve({ code, out, err: errOut }))
    })
  })
}

async function main() {
  // 1. whoami
  const who = await runCoder(['whoami'])
  if (who.code === 0) pass(1, 'coder whoami')
  else fail(1, 'coder whoami', who.stderr || who.stdout || `exit ${who.code}`)

  // 2. list
  let ws
  try {
    ws = await readWorkspace()
    const b = ws.latest_build ?? {}
    pass(2, 'coder list -o json', `status=${b.status}, agents=[${agentNames(ws).join(', ')}], deadline=${b.deadline ?? 'none'}`)
  } catch (e) {
    fail(2, 'coder list -o json', e.message)
  }
  const deadlineBefore = ws?.latest_build?.deadline

  // 3. ssh2 over `coder ssh --stdio`
  let ssh2
  try {
    ssh2 = await import('ssh2')
  } catch {
    fail(3, 'ssh2 connect over coder ssh --stdio', 'ssh2 is not installed: run npm i --no-save ssh2')
    return
  }
  const Client = ssh2.Client ?? ssh2.default?.Client
  const child = spawn('coder', ['ssh', '--stdio', target], { stdio: ['pipe', 'pipe', 'pipe'] })
  let childStderr = ''
  let childError
  child.stderr.on('data', (d) => (childStderr += d))
  child.on('error', (e) => {
    childError = e.code === 'ENOENT' ? 'coder CLI not found on PATH' : e.message
  })
  const client = new Client()
  let connected = false
  try {
    await new Promise((resolve, reject) => {
      if (!child.stdout || !child.stdin) return reject(new Error('could not start coder ssh'))
      const sock = Duplex.from({ readable: child.stdout, writable: child.stdin })
      child.on('error', () => reject(new Error(childError ?? 'coder ssh failed to start')))
      client.on('ready', resolve)
      client.on('error', reject)
      client.connect({
        sock,
        username: 'coder',
        authHandler: ['none'],
        readyTimeout: 60000,
        hostVerifier: () => true,
      })
    })
    connected = true
    pass(3, 'ssh2 connect over coder ssh --stdio (auth none)')
  } catch (e) {
    fail(3, 'ssh2 connect over coder ssh --stdio (auth none)', `${e.message}${childStderr ? ` | coder: ${childStderr.slice(-300)}` : ''}`)
  }

  const cleanup = () => {
    try {
      client.end()
    } catch {}
    child.kill()
  }

  if (!connected) {
    console.log('SKIP 4-6. no connection (if auth was rejected, key-based auth is needed)')
    failures++
    cleanup()
    return
  }

  // 4. claude --version
  try {
    const r = await exec(client, `bash -lc 'claude --version'`)
    if (r.code === 0) pass(4, 'claude --version', r.out.trim())
    else fail(4, 'claude --version', `exit ${r.code}: ${(r.err || r.out).trim().slice(0, 300)}`)
  } catch (e) {
    fail(4, 'claude --version', e.message)
  }

  // 5. SFTP readdir of home
  try {
    const entries = await new Promise((resolve, reject) => {
      client.sftp((err, sftp) => {
        if (err) return reject(err)
        sftp.readdir('.', (e, list) => (e ? reject(e) : resolve(list)))
      })
    })
    pass(5, 'SFTP readdir of home', `${entries.length} entries`)
  } catch (e) {
    fail(5, 'SFTP readdir of home', e.message)
  }

  // 6. hold the connection and see whether the deadline moves
  try {
    console.log(`... holding the connection for ${HOLD_MS / 60000} minutes with sleep 300`)
    const lost = new Promise((_, reject) => client.once('close', () => reject(new Error('connection closed while holding'))))
    await Promise.race([exec(client, 'sleep 300'), lost])
    const after = await readWorkspace()
    const deadlineAfter = after.latest_build?.deadline
    if (!deadlineBefore || !deadlineAfter) {
      fail(6, 'deadline after holding the connection', `before=${deadlineBefore ?? 'none'}, after=${deadlineAfter ?? 'none'}`)
    } else if (Date.parse(deadlineAfter) > Date.parse(deadlineBefore)) {
      pass(6, 'deadline moved later while connected', `before=${deadlineBefore}, after=${deadlineAfter}`)
    } else {
      fail(6, 'deadline did not move later while connected', `before=${deadlineBefore}, after=${deadlineAfter}`)
    }
  } catch (e) {
    fail(6, 'hold connection for 5 minutes', e.message)
  }

  cleanup()
}

try {
  await main()
} catch (e) {
  fail('?', 'unexpected error', e.message)
}
console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
