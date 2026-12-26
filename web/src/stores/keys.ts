// A NUL cannot be in a workspace or folder name, so keys never clash.
export function folderKey(ws: string, folder: string): string {
  return `${ws}\u0000${folder}`
}
