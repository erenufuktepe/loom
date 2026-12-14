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
        // Jira's category keys: 'new' is To Do, 'indeterminate' is In Progress.
        stage: str(field(field(fields.status, 'statusCategory'), 'key')) === 'new' ? 'todo' : 'in-progress',
        type: str(field(fields.issuetype, 'name')),
        priority: str(field(fields.priority, 'name')),
        updated: str(fields.updated),
        url: `${site.url}/browse/${key}`,
      }
    })
  }
}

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
