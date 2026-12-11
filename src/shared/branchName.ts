const MAX_LENGTH = 48

/**
 * A branch name from a job's title: lowercase kebab-case, no slashes, cut at a
 * word. A Jira title ("APP-12 Fix login") gives "app-12-fix-login".
 */
export function branchName(title: string): string {
  const slug = title
    .split('\n')[0]!
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length <= MAX_LENGTH) return slug || 'loom-job'
  const cut = slug.slice(0, MAX_LENGTH + 1)
  const atWord = cut.lastIndexOf('-')
  return (atWord > 10 ? cut.slice(0, atWord) : slug.slice(0, MAX_LENGTH)).replace(/-+$/, '')
}
