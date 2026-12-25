export function createWorktree(
  folder: string,
  name?: string,
  dataDir?: string,
  check?: () => void | Promise<void>,
  copy?: readonly string[]
): Promise<{ folder: string; branch: string; copied: string[] }>
export function copyFiles(
  from: string,
  to: string,
  patterns: readonly string[]
): string[]
