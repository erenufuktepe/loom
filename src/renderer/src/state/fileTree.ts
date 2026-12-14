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
