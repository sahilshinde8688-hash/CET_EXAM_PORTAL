import { describe, expect, it } from 'vitest'
import { buildMobileUrl, isLocalNetworkHost } from './mobileUrl'

describe('buildMobileUrl', () => {
  it('uses the selected LAN host and preserves the frontend port', () => {
    expect(buildMobileUrl('http://localhost:5173', '/mock-tests', '192.168.1.24'))
      .toBe('http://192.168.1.24:5173/mock-tests')
  })

  it('keeps the deployed origin and its port instead of using a server LAN address', () => {
    expect(buildMobileUrl('https://portal.example.test:8443', '/results', '10.0.0.12'))
      .toBe('https://portal.example.test:8443/results')
  })

  it('recognizes private IPv4 and loopback hosts only', () => {
    expect(isLocalNetworkHost('172.20.1.2')).toBe(true)
    expect(isLocalNetworkHost('8.8.8.8')).toBe(false)
  })
})
