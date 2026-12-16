import type { JiraCard, JiraSite } from '@shared/models'

type Json = Record<string, unknown>

/**
 * Reads Atlassian MCP tool results. Their exact wrapping can change between
 * server versions, so it looks for the shapes it needs instead of a fixed path.
 */
export class JiraResultParser {
  /** Sites with Jira. Older servers send `id` and `name`; v2 sends `cloudId` and a product list. */
  sites(result: unknown): JiraSite[] {
    const siteId = (item: Json) => str(item.cloudId) ?? str(item.id)
    return findArray(result, (item) => siteId(item) !== null && typeof item.url === 'string')
      .filter((item) => !Array.isArray(item.products) || item.products.some((p) => field(p, 'id') === 'jira'))
      .map((item) => ({
        id: siteId(item)!,
        name: str(item.name) ?? hostOf(item.url as string),
        url: (item.url as string).replace(/\/+$/, ''),
      }))
  }

  cards(result: unknown, site: JiraSite): Omit<JiraCard, 'suggestedProjectId'>[] {
    return findArray(result, (item) => typeof item.key === 'string' && isObject(item.fields)).map((issue) => {
      const key = issue.key as string
      const fields = issue.fields as Json
      return {
        key,
        projectKey: str(field(fields.project, 'key')) ?? key.split('-')[0]!,
        summary: str(fields.summary) ?? '',
        status: str(field(fields.status, 'name')) ?? '',
        stage: stageOf(fields.status),
        type: str(field(fields.issuetype, 'name')),
        priority: str(field(fields.priority, 'name')),
        updated: str(fields.updated),
        url: `${site.url}/browse/${key}`,
      }
    })
  }

  /**
   * An issue's workflow steps: `to` is the target status's name, `category` its category key ('indeterminate' = In
   * Progress).
   */
  transitions(result: unknown): { id: string; name: string; to: string | null; category: string | null }[] {
    const transitionId = (item: Json) => str(item.id) ?? (typeof item.id === 'number' ? String(item.id) : null)
    return findArray(result, (item) => transitionId(item) !== null && typeof item.name === 'string' && isObject(item.to))
      .map((item) => ({
        id: transitionId(item)!,
        name: item.name as string,
        to: str(field(item.to, 'name')),
        category: str(field(field(item.to, 'statusCategory'), 'key')),
      }))
  }
}

/**
 * Which list a status goes in, from its Jira status category: 'new' is To Do, 'done' is Done, 'indeterminate' In
 * Progress. Servers send the category in different shapes (`key`, `name`, `id`, `colorName`, or a plain string, under
 * `statusCategory` or `category`); without one, common status names decide, and anything else is In Progress.
 */
function stageOf(status: unknown): JiraCard['stage'] {
  const category = field(status, 'statusCategory') ?? field(status, 'category')
  const named = typeof category === 'string' ? category : null
  const hints = [
    field(category, 'key'),
    field(category, 'name'),
    field(category, 'colorName'),
    field(category, 'id'),
    named,
  ].map((hint) => (typeof hint === 'number' ? String(hint) : str(hint)?.trim().toLowerCase()))
  for (const hint of hints) {
    if (!hint) continue
    if (CATEGORY_HINTS.todo.includes(hint)) return 'todo'
    if (CATEGORY_HINTS.done.includes(hint)) return 'done'
    if (CATEGORY_HINTS['in-progress'].includes(hint)) return 'in-progress'
  }
  const name = str(field(status, 'name'))?.trim().toLowerCase() ?? ''
  if (TODO_NAME.test(name)) return 'todo'
  return DONE_NAME.test(name) ? 'done' : 'in-progress'
}

// Jira's status category key, name, colour and id for each list.
const CATEGORY_HINTS: Record<JiraCard['stage'], string[]> = {
  todo: ['new', 'to do', 'blue-gray', '2'],
  'in-progress': ['indeterminate', 'in progress', 'yellow', '4'],
  done: ['done', 'green', '3'],
}
const TODO_NAME = /^(backlog|open|new|reopened|to ?do|selected for development|ready( for development)?)$/
const DONE_NAME = /^(done|resolved|closed|released|completed?|won'?t (do|fix)|cancell?ed|rejected|duplicate)$/

function findArray(value: unknown, matches: (item: Json) => boolean, depth = 0): Json[] {
  if (depth > 4) return []
  if (Array.isArray(value)) {
    const items = value.filter(isObject)
    if (items.length > 0 && items.every(matches)) return items
    if (value.length === 0) return []
    for (const item of value) {
      const found = findArray(item, matches, depth + 1)
      if (found.length) return found
    }
    return []
  }
  if (isObject(value)) {
    for (const child of Object.values(value)) {
      const found = findArray(child, matches, depth + 1)
      if (found.length) return found
    }
  }
  return []
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function field(value: unknown, key: string): unknown {
  return isObject(value) ? value[key] : undefined
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
