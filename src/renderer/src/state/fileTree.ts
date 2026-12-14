/** A file has no `children`; a folder always has them. */
export interface TreeNode {
  name: string
  path: string
  children?: TreeNode[]
}

/** Nests forward-slash paths into folders: folders first, then files, each sorted by name ignoring case. */
export function buildTree(files: string[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] }
  for (const file of files) {
    let node = root
    const parts = file.split('/')
    parts.forEach((name, index) => {
      const path = parts.slice(0, index + 1).join('/')
      const isFile = index === parts.length - 1
      let next = node.children!.find((child) => child.name === name && !child.children === isFile)
      if (!next) {
        next = isFile ? { name, path } : { name, path, children: [] }
        node.children!.push(next)
      }
      node = next
    })
  }
  return sortTree(root.children!)
}

function sortTree(nodes: TreeNode[]): TreeNode[] {
  return nodes
    .map((node) => (node.children ? { ...node, children: sortTree(node.children) } : node))
    .sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export type Language = 'javascript' | 'typescript' | 'jsx' | 'tsx' | 'json' | 'css' | 'html' | 'markdown' | 'python'

const BY_EXTENSION: Record<string, Language> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  json: 'json',
  css: 'css',
  html: 'html',
  htm: 'html',
  md: 'markdown',
  py: 'python',
}

/** The syntax to color a file with, or null to show it plain. */
export function languageFor(path: string): Language | null {
  const name = path.split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? (BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? null) : null
}
