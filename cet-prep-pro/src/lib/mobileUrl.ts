export function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') return true

  const octets = host.split('.').map(Number)
  if (octets.length !== 4 || octets.some(octet => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
  return octets[0] === 10
    || octets[0] === 127
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168)
}

export function buildMobileUrl(currentOrigin: string, currentPath: string, selectedHost: string): string {
  const origin = new URL(currentOrigin)
  const target = new URL(currentPath || '/', origin)
  if (isLocalNetworkHost(origin.hostname) && selectedHost) target.hostname = selectedHost
  return target.toString()
}
