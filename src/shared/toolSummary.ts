/** One line saying what a tool call works on: its command, file, pattern, URL, description or skill. */
export function toolSummary(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const fields = input as Record<string, unknown>
  const value = fields.command ?? fields.file_path ?? fields.pattern ?? fields.url ?? fields.description ?? fields.skill
  return typeof value === 'string' ? value.split('\n')[0]! : ''
}
