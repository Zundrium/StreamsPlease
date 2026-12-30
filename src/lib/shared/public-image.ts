function isPublicV4(host: string): boolean {
  const [a, b, c] = host.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
    || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2))))
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}

function isPublicHost(hostname: string): boolean {
  if (hostname.startsWith('[')) return /^\[(?!2002:|2001:(?:0?:|db8:))[23][\da-f]{3}:/.test(hostname);
  if (/^\d+(?:\.\d+){3}$/.test(hostname)) return isPublicV4(hostname);
  return !/(?:^|\.)localhost\.*$/.test(hostname);
}

export function publicImage(source: string | undefined): URL | undefined {
  try {
    const url = new URL(source ?? '');
    const { protocol, username, password, hostname } = url;
    return protocol === 'https:' && !username && !password && isPublicHost(hostname) ? url : undefined;
  } catch {
    return undefined;
  }
}
