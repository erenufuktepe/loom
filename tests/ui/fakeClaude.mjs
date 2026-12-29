// Stands in for the Claude Code CLI in the UI tests (LOOM_FAKE_CLAUDE): the SDK's stream-json on stdin and stdout, no
// network and no model. What the message says picks the turn: "edit" asks for approval, "keep working" runs until
// it's stopped, "write notes" writes NOTES.md, "fail once" fails the first time, anything else is answered at once.
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const session_id = randomUUID()
const loggedIn = !process.env.LOOM_FAKE_CLAUDE_LOGGED_OUT
let waiting = null
let failed = false

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const send = (message) => write({ uuid: randomUUID(), session_id, parent_tool_use_id: null, ...message })
const stream = (event) => send({ type: 'stream_event', event })
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const say = async (text) => {
  stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  for (const word of text.split(/(?<= )/)) {
    stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } })
    await pause(10)
  }
  send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })
}
const useTool = (id, name, input) =>
  send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const toolResult = (id, text, isError = false) =>
  send({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }] },
  })
const end = (fields = { subtype: 'success', is_error: false, result: '' }) =>
  send({ type: 'result', duration_ms: 1000, duration_api_ms: 0, num_turns: 1, total_cost_usd: 0, ...fields })

async function turn(text) {
  const init = { cwd: process.cwd(), tools: [], mcp_servers: [], slash_commands: [], model: 'fake', permissionMode: 'default' }
  send({ type: 'system', subtype: 'init', ...init })
  if (text.includes('keep working')) {
    await say('Still going…')
    useTool(randomUUID(), 'Agent', { subagent_type: 'Explore', description: 'Look around', prompt: 'Look around' })
    return
  }
  if (text.includes('fail once') && !failed) {
    failed = true
    return end({ subtype: 'error_during_execution', is_error: true, errors: ['The made-up network is down'] })
  }
  if (text.includes('write notes')) writeFileSync('NOTES.md', '# Notes\n')
  if (text.includes('edit')) {
    await say('I need to change a file.')
    const id = randomUUID()
    const input = { file_path: 'index.ts', old_string: 'a', new_string: 'b' }
    useTool(id, 'Edit', input)
    const answer = new Promise((resolve) => (waiting = { id: randomUUID(), resolve }))
    const request = { subtype: 'can_use_tool', tool_name: 'Edit', input, tool_use_id: id }
    write({ type: 'control_request', request_id: waiting.id, request })
    const { behavior } = await answer
    toolResult(id, behavior === 'allow' ? 'Edited' : 'Denied', behavior !== 'allow')
    await say(behavior === 'allow' ? 'The edit is **finished**.' : 'I left the file alone.')
  } else {
    await say(`You said: ${text}`)
  }
  end()
}

const answers = {
  initialize: () => ({
    commands: [{ name: 'demo-skill', description: 'A made-up skill', argumentHint: '' }],
    agents: [],
    output_style: 'default',
    available_output_styles: ['default'],
    models: [{ value: 'opus', displayName: 'Opus', description: 'Made up', supportedEffortLevels: ['low', 'medium', 'high'] }],
    account: loggedIn ? { email: 'tester@example.com', subscriptionType: 'max' } : {},
  }),
  mcp_status: () => ({ mcpServers: [] }),
}

createInterface({ input: process.stdin })
  .on('line', (line) => {
    const message = JSON.parse(line)
    if (message.type === 'control_request') {
      const { request_id, request } = message
      write({
        type: 'control_response',
        response: { subtype: 'success', request_id, response: answers[request.subtype]?.() ?? {} },
      })
      if (request.subtype === 'interrupt') end({ subtype: 'error_during_execution', is_error: true, errors: [] })
    } else if (message.type === 'control_response' && message.response.request_id === waiting?.id) {
      waiting.resolve(message.response.response)
    } else if (message.type === 'user') {
      const { content } = message.message
      void turn(typeof content === 'string' ? content : content.map((block) => block.text ?? '').join(' '))
    }
  })
  .on('close', () => process.exit(0))
