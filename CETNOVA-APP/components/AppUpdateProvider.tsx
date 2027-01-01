import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { PropsWithChildren } from 'react';

import { isApkInstallerAvailable } from '@/modules/apk-installer/src';
import { getInstalledPackageInfo } from '@/modules/apk-installer/src';
import {
  compareAppVersions,
  fetchLatestRelease,
  isTrustedApkDownloadUrl,
} from '@/services/appUpdates';
import type { AppRelease } from '@/services/appUpdates';
import Constants from 'expo-constants';

type CachedUpdateCheck = {
  checkedAt: number;
  etag: string | null;
  release: AppRelease;
};

type AppUpdateContextValue = {
  mandatoryRelease: AppRelease | null;
  optionalRelease: AppRelease | null;
  startupCheckError: string | null;
  refreshLatestRelease: (forceFresh?: boolean) => Promise<AppRelease>;
  dismissOptionalUpdate: () => Promise<void>;
};

const AppUpdateContext = createContext<AppUpdateContextValue | null>(null);
const UPDATE_CACHE_KEY = 'cetnova.latest-app-release.v1';
const DISMISSED_UPDATE_VERSION_KEY = 'cetnova.dismissed-update-version.v1';
const STARTUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function releaseAvailableForUpdate(release: AppRelease, installedVersion: string): boolean {
  return Boolean(installedVersion && compareAppVersions(installedVersion, release.version) < 0);
}

function parseCachedUpdateCheck(value: string | null): CachedUpdateCheck | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed) || !isRecord(parsed.release)) return null;
    const release = parsed.release;
    if (
      typeof parsed.checkedAt !== 'number'
      || !Number.isFinite(parsed.checkedAt)
      || !(typeof parsed.etag === 'string' || parsed.etag === null)
      || typeof release.version !== 'string'
      || typeof release.title !== 'string'
      || typeof release.notes !== 'string'
      || typeof release.mandatory !== 'boolean'
      || typeof release.pageUrl !== 'string'
      || !isRecord(release.apk)
      || typeof release.apk.name !== 'string'
      || typeof release.apk.downloadUrl !== 'string'
      || typeof release.apk.size !== 'number'
      || !Number.isSafeInteger(release.apk.size)
      || release.apk.size <= 0
      || !isTrustedApkDownloadUrl(release.apk.downloadUrl)
    ) {
      return null;
    }
    compareAppVersions(release.version, release.version);
    return {
      checkedAt: parsed.checkedAt,
      etag: parsed.etag,
      release: release as AppRelease,
    };
  } catch {
    return null;
  }
}

async function readCachedUpdateCheck(): Promise<CachedUpdateCheck | null> {
  return parseCachedUpdateCheck(await SecureStore.getItemAsync(UPDATE_CACHE_KEY));
}

async function saveCachedUpdateCheck(cache: CachedUpdateCheck): Promise<void> {
  try {
    await SecureStore.setItemAsync(UPDATE_CACHE_KEY, JSON.stringify({
      ...cache,
      release: { ...cache.release, notes: cache.release.notes.slice(0, 500) },
    }));
  } catch (error) {
    console.warn('CETNova could not cache GitHub release metadata.', error);
  }
}

function releaseRequiresUpdate(release: AppRelease, installedVersion: string): boolean {
  return Boolean(
    installedVersion
    && release.mandatory
    && compareAppVersions(installedVersion, release.version) < 0,
  );
}

export function AppUpdateProvider({ children }: PropsWithChildren) {
  const [mandatoryRelease, setMandatoryRelease] = useState<AppRelease | null>(null);
  const [optionalRelease, setOptionalRelease] = useState<AppRelease | null>(null);
  const [startupCheckError, setStartupCheckError] = useState<string | null>(null);
  const fallbackVersion = Constants.expoConfig?.version ?? 'unknown';
  const [installedVersion, setInstalledVersion] = useState(fallbackVersion);
  const [installedVersionReady, setInstalledVersionReady] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const readInstalledVersion = async () => {
      if (Platform.OS !== 'android' || !isApkInstallerAvailable) {
        if (isMounted) setInstalledVersionReady(true);
        return;
      }
      try {
        const packageInfo = await getInstalledPackageInfo();
        if (isMounted) setInstalledVersion(packageInfo.versionName);
      } catch (error) {
        console.warn('CETNova could not read the installed Android package version.', error);
      } finally {
        if (isMounted) setInstalledVersionReady(true);
      }
    };
    void readInstalledVersion();
    return () => {
      isMounted = false;
    };
  }, []);

  const refreshLatestRelease = useCallback(async (forceFresh = false) => {
    let cache: CachedUpdateCheck | null = null;
    if (!forceFresh) {
      try {
        cache = await readCachedUpdateCheck();
      } catch (error) {
        console.warn('CETNova could not read cached GitHub release metadata.', error);
      }
    }
    const result = await fetchLatestRelease(forceFresh ? {} : {
      etag: cache?.etag,
      cachedRelease: cache?.release,
    });
    const nextCache: CachedUpdateCheck = {
      checkedAt: Date.now(),
      etag: result.etag,
      release: result.release,
    };
    if (Platform.OS === 'android') await saveCachedUpdateCheck(nextCache);
    const mandatory = releaseRequiresUpdate(result.release, installedVersion);
    const optional = !mandatory && releaseAvailableForUpdate(result.release, installedVersion);
    let dismissedVersion: string | null = null;
    if (optional) {
      try {
        dismissedVersion = await SecureStore.getItemAsync(DISMISSED_UPDATE_VERSION_KEY);
      } catch {
        dismissedVersion = null;
      }
    }
    setMandatoryRelease(mandatory ? result.release : null);
    setOptionalRelease(optional && dismissedVersion !== result.release.version ? result.release : null);
    setStartupCheckError(null);
    return result.release;
  }, [installedVersion]);

  const dismissOptionalUpdate = useCallback(async () => {
    if (!optionalRelease) return;
    try {
      await SecureStore.setItemAsync(DISMISSED_UPDATE_VERSION_KEY, optionalRelease.version);
    } catch (error) {
      console.warn('CETNova could not save dismissed update version.', error);
    }
    setOptionalRelease(null);
  }, [optionalRelease]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isApkInstallerAvailable || !installedVersionReady) return undefined;
    let isMounted = true;

    const checkForMandatoryUpdate = async () => {
      let cache: CachedUpdateCheck | null = null;
      try {
        cache = await readCachedUpdateCheck();
      } catch (error) {
        console.warn('CETNova could not read cached GitHub release metadata.', error);
      }
      if (!isMounted) return;

      if (cache && releaseRequiresUpdate(cache.release, installedVersion)) {
        setMandatoryRelease(cache.release);
        setOptionalRelease(null);
      } else if (cache && releaseAvailableForUpdate(cache.release, installedVersion)) {
        let dismissedVersion: string | null = null;
        try {
          dismissedVersion = await SecureStore.getItemAsync(DISMISSED_UPDATE_VERSION_KEY);
        } catch {
          dismissedVersion = null;
        }
        if (dismissedVersion !== cache.release.version) setOptionalRelease(cache.release);
      }
      if (cache && Date.now() - cache.checkedAt < STARTUP_CHECK_INTERVAL_MS) return;

      try {
        await refreshLatestRelease();
      } catch (error) {
        if (!isMounted) return;
        setStartupCheckError('Automatic update verification failed. Open Settings and check for updates manually.');
        console.warn('CETNova could not verify mandatory updates at startup.', error);
      }
    };

    void checkForMandatoryUpdate();
    return () => {
      isMounted = false;
    };
  }, [installedVersion, installedVersionReady, refreshLatestRelease]);

  const value = useMemo(() => ({
    mandatoryRelease,
    optionalRelease,
    startupCheckError,
    refreshLatestRelease,
    dismissOptionalUpdate,
  }), [mandatoryRelease, optionalRelease, startupCheckError, refreshLatestRelease, dismissOptionalUpdate]);

  return <AppUpdateContext.Provider value={value}>{children}</AppUpdateContext.Provider>;
}

export function useAppUpdates(): AppUpdateContextValue {
  const context = useContext(AppUpdateContext);
  if (!context) throw new Error('useAppUpdates must be used inside AppUpdateProvider.');
  return context;
}
