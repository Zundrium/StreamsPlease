export function matchesMediaPath(path: string | null, baseUrl: string): boolean {
  return path === baseUrl || Boolean(path?.startsWith(`${baseUrl}/`));
}
