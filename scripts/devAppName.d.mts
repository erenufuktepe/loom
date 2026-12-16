export const NAME: string
export function renameCommands(plist: string, name?: string): string[][]
export function renameDevBundle(
  root: string,
  options?: { platform?: string; exists?: (path: string) => boolean; run?: (args: string[]) => unknown },
): boolean
