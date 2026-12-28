import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  compareAppVersions,
  fetchLatestRelease,
  isAppUpdateAvailable,
  parseLatestRelease,
} from '../services/appUpdates';

const releasePayload = {
  tag_name: 'v1.2.0',
  name: 'CETNova Android v1.2.0',
  html_url: 'https://github.com/sahilshinde8688-hash/CET_EXAM_PORTAL/releases/tag/v1.2.0',
  body: 'Security fixes.\n\n<!-- CETNOVA-MANDATORY-UPDATE: true -->',
  assets: [{
    name: 'cetnova-universal.apk',
    browser_download_url: 'https://github.com/sahilshinde8688-hash/CET_EXAM_PORTAL/releases/download/v1.2.0/cetnova-universal.apk',
    size: 1200,
  }],
};

function jsonResponse(payload: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', ...Object.fromEntries(new Headers(headers).entries()) },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CETNova app updates', () => {
  it('compares semantic versions including prereleases and v-prefixed tags', () => {
    expect(compareAppVersions('v1.2.0', '1.2.0')).toBe(0);
    expect(compareAppVersions('1.2.0-beta.2', '1.2.0-beta.10')).toBe(-1);
    expect(compareAppVersions('1.2.0-rc.1', '1.2.0')).toBe(-1);
    expect(compareAppVersions('1.3.0', '1.2.9')).toBe(1);
    expect(isAppUpdateAvailable('1.0.0', 'v1.0.1')).toBe(true);
    expect(isAppUpdateAvailable('1.0.1', '1.0.0')).toBe(false);
  });

  it('parses release notes, the mandatory marker, and the release APK asset', () => {
    expect(parseLatestRelease(releasePayload)).toEqual({
      version: '1.2.0',
      title: 'CETNova Android v1.2.0',
      notes: 'Security fixes.',
      mandatory: true,
      pageUrl: releasePayload.html_url,
      apk: {
        name: 'cetnova-universal.apk',
        downloadUrl: releasePayload.assets[0]!.browser_download_url,
        size: 1200,
      },
    });
  });

  it('rejects releases with invalid versions, missing APKs, or untrusted download URLs', () => {
    expect(() => parseLatestRelease({ ...releasePayload, tag_name: 'release-latest' }))
      .toThrow('Invalid app version');
    expect(() => parseLatestRelease({ ...releasePayload, assets: [] }))
      .toThrow('does not include an APK file');
    expect(() => parseLatestRelease({
      ...releasePayload,
      assets: [{
        ...releasePayload.assets[0],
        browser_download_url: 'https://example.com/cetnova.apk',
      }],
    })).toThrow('not a trusted CETNova');
  });

  it('uses GitHub API conditional requests and the cached release on HTTP 304', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      status: 304,
      headers: { etag: '"release-etag"' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const cachedRelease = parseLatestRelease(releasePayload);
    const result = await fetchLatestRelease({ etag: '"release-etag"', cachedRelease });

    expect(result).toEqual({ release: cachedRelease, etag: '"release-etag"' });
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Accept: 'application/vnd.github+json',
      'If-None-Match': '"release-etag"',
    });
  });

  it('surfaces GitHub API rate limits clearly', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}, 403)));

    await expect(fetchLatestRelease()).rejects.toThrow('GitHub limited release checks');
  });
});
