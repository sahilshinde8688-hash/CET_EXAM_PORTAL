const GITHUB_REPOSITORY = 'sahilshinde8688-hash/CET_EXAM_PORTAL';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases/latest`;
const RELEASE_DOWNLOAD_PATH = `/${GITHUB_REPOSITORY}/releases/download/`;
const MANDATORY_UPDATE_MARKER = /<!--\s*CETNOVA-MANDATORY-UPDATE\s*:\s*true\s*-->/i;
const MANDATORY_UPDATE_MARKER_LINE = /<!--\s*CETNOVA-MANDATORY-UPDATE\s*:\s*(?:true|false)\s*-->/gi;

export type ApkReleaseAsset = {
  name: string;
  downloadUrl: string;
  size: number;
};

export type AppRelease = {
  version: string;
  title: string;
  notes: string;
  mandatory: boolean;
  pageUrl: string;
  apk: ApkReleaseAsset;
};

export type LatestReleaseResult = {
  release: AppRelease;
  etag: string | null;
};

type FetchLatestReleaseOptions = {
  etag?: string | null;
  cachedRelease?: AppRelease | null;
};

type ParsedVersion = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[] | null;
};

function parseVersion(value: string): ParsedVersion {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(value);
  if (!match) {
    throw new Error(`Invalid app version "${value}". Use a semantic version such as 1.2.3.`);
  }

  const [major, minor, patch] = match.slice(1, 4).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) {
    throw new Error(`Invalid app version "${value}". Version numbers are too large.`);
  }

  return {
    major,
    minor,
    patch,
    prerelease: match[4]?.split('.') ?? null,
  };
}

function comparePrerelease(left: string[] | null, right: string[] | null): number {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;

  const sharedLength = Math.min(left.length, right.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPart = left[index]!;
    const rightPart = right[index]!;
    const leftIsNumeric = /^\d+$/.test(leftPart);
    const rightIsNumeric = /^\d+$/.test(rightPart);

    if (leftIsNumeric && rightIsNumeric) {
      const leftNumber = Number(leftPart);
      const rightNumber = Number(rightPart);
      if (leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1;
    } else if (leftIsNumeric !== rightIsNumeric) {
      return leftIsNumeric ? -1 : 1;
    } else if (leftPart !== rightPart) {
      return leftPart < rightPart ? -1 : 1;
    }
  }

  if (left.length === right.length) return 0;
  return left.length < right.length ? -1 : 1;
}

export function compareAppVersions(left: string, right: string): number {
  const leftVersion = parseVersion(left);
  const rightVersion = parseVersion(right);

  for (const part of ['major', 'minor', 'patch'] as const) {
    if (leftVersion[part] !== rightVersion[part]) {
      return leftVersion[part] < rightVersion[part] ? -1 : 1;
    }
  }

  return comparePrerelease(leftVersion.prerelease, rightVersion.prerelease);
}

export function isAppUpdateAvailable(installedVersion: string, latestVersion: string): boolean {
  return compareAppVersions(latestVersion, installedVersion) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTrustedApkDownloadUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && url.hostname === 'github.com'
      && url.port === ''
      && url.pathname.startsWith(RELEASE_DOWNLOAD_PATH);
  } catch {
    return false;
  }
}

function selectApkAsset(assets: unknown): ApkReleaseAsset {
  if (!Array.isArray(assets)) {
    throw new Error('The latest GitHub release does not contain an APK asset list.');
  }

  const apkAssets = assets.filter((asset): asset is Record<string, unknown> => (
    isRecord(asset)
    && typeof asset.name === 'string'
    && /\.apk$/i.test(asset.name)
    && typeof asset.browser_download_url === 'string'
    && typeof asset.size === 'number'
  ));

  if (apkAssets.length === 0) {
    throw new Error('The latest GitHub release does not include an APK file.');
  }

  const universalAssets = apkAssets.filter(asset => /universal/i.test(String(asset.name)));
  const unqualifiedAssets = apkAssets.filter(asset => !/(?:arm64|armeabi|x86|x64)/i.test(String(asset.name)));
  const selected = universalAssets.length === 1
    ? universalAssets[0]
    : apkAssets.length === 1
      ? apkAssets[0]
      : unqualifiedAssets.length === 1
        ? unqualifiedAssets[0]
        : null;

  if (!selected) {
    throw new Error('The latest GitHub release contains multiple APKs. Publish one universal APK to enable automatic updates.');
  }

  const downloadUrl = String(selected.browser_download_url);
  if (!isTrustedApkDownloadUrl(downloadUrl)) {
    throw new Error('The APK asset URL is not a trusted CETNova GitHub Release download.');
  }
  if (!Number.isSafeInteger(selected.size) || Number(selected.size) <= 0) {
    throw new Error('The APK asset has an invalid file size.');
  }

  return {
    name: String(selected.name),
    downloadUrl,
    size: Number(selected.size),
  };
}

export function parseLatestRelease(payload: unknown): AppRelease {
  if (!isRecord(payload)) {
    throw new Error('GitHub returned an invalid release response.');
  }

  const tagName = payload.tag_name;
  const releasePage = payload.html_url;
  if (typeof tagName !== 'string' || typeof releasePage !== 'string') {
    throw new Error('GitHub returned a release without a version tag or release page.');
  }

  const parsedVersion = parseVersion(tagName);
  const version = tagName.replace(/^v/i, '');
  const pageUrl = new URL(releasePage);
  if (pageUrl.protocol !== 'https:' || pageUrl.hostname !== 'github.com'
    || !pageUrl.pathname.startsWith(`/${GITHUB_REPOSITORY}/releases/tag/`)) {
    throw new Error('GitHub returned an unexpected CETNova release page URL.');
  }

  const body = typeof payload.body === 'string' ? payload.body : '';
  const mandatory = MANDATORY_UPDATE_MARKER.test(body);
  const notes = body.replace(MANDATORY_UPDATE_MARKER_LINE, '').trim();
  return {
    version: `${parsedVersion.major}.${parsedVersion.minor}.${parsedVersion.patch}${parsedVersion.prerelease
      ? `-${parsedVersion.prerelease.join('.')}`
      : ''}`,
    title: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : tagName,
    notes,
    mandatory,
    pageUrl: pageUrl.toString(),
    apk: selectApkAsset(payload.assets),
  };
}

export async function fetchLatestRelease(
  options: FetchLatestReleaseOptions = {},
): Promise<LatestReleaseResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (options.etag && options.cachedRelease) headers['If-None-Match'] = options.etag;

  let response: Response;
  try {
    response = await fetch(LATEST_RELEASE_API, { headers, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Checking GitHub Releases timed out. Check your connection and try again.');
    }
    throw new Error(error instanceof Error
      ? `Unable to connect to GitHub Releases: ${error.message}`
      : 'Unable to connect to GitHub Releases. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 304) {
    if (options.cachedRelease) {
      return { release: options.cachedRelease, etag: options.etag ?? null };
    }
    return fetchLatestRelease();
  }

  if (response.status === 404) {
    throw new Error('No published CETNova GitHub Release was found.');
  }
  if (response.status === 403) {
    throw new Error('GitHub limited release checks. Try again later or open the CETNova Releases page.');
  }
  if (!response.ok) {
    throw new Error(`GitHub release check failed with HTTP ${response.status}. Try again later.`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('GitHub returned invalid release data. Try again later.');
  }

  return {
    release: parseLatestRelease(payload),
    etag: response.headers.get('etag'),
  };
}
