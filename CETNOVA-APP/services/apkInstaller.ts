import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';

import { canRequestPackageInstalls } from '../modules/apk-installer/src';
import { isTrustedApkDownloadUrl } from './appUpdates';
import type { ApkReleaseAsset } from './appUpdates';

const INSTALL_PACKAGE_ACTION = 'android.intent.action.INSTALL_PACKAGE';
const GRANT_READ_URI_PERMISSION = 1;

export type ApkDownloadProgress = {
  bytesWritten: number;
  totalBytes: number;
};

export async function downloadUpdateApk(
  asset: ApkReleaseAsset,
  version: string,
  onProgress: (progress: ApkDownloadProgress) => void,
): Promise<string> {
  if (Platform.OS !== 'android') {
    throw new Error('APK downloads are available only in the CETNova Android app.');
  }
  if (!isTrustedApkDownloadUrl(asset.downloadUrl)) {
    throw new Error('The APK download URL is not a trusted CETNova GitHub Release asset.');
  }
  if (!FileSystem.cacheDirectory) {
    throw new Error('CETNova could not access Android storage for the update download.');
  }

  const safeVersion = version.replace(/[^a-zA-Z0-9.-]/g, '_');
  const destination = `${FileSystem.cacheDirectory}cetnova-update-${safeVersion}.apk`;
  await FileSystem.deleteAsync(destination, { idempotent: true });

  try {
    const download = FileSystem.createDownloadResumable(
      asset.downloadUrl,
      destination,
      {},
      progress => onProgress({
        bytesWritten: progress.totalBytesWritten,
        totalBytes: progress.totalBytesExpectedToWrite,
      }),
    );
    const result = await download.downloadAsync();
    if (!result || result.status < 200 || result.status >= 300) {
      throw new Error(`GitHub returned HTTP ${result?.status ?? 'no response'} while downloading the APK.`);
    }

    const fileInfo = await FileSystem.getInfoAsync(result.uri);
    if (!fileInfo.exists || fileInfo.size !== asset.size) {
      throw new Error('The downloaded APK is incomplete or does not match the release asset size.');
    }
    return result.uri;
  } catch (error) {
    try {
      await FileSystem.deleteAsync(destination, { idempotent: true });
    } catch (cleanupError) {
      console.warn('CETNova could not remove an incomplete APK download.', cleanupError);
    }
    throw new Error(error instanceof Error
      ? `Could not download the update: ${error.message}`
      : 'Could not download the update. Check your connection and try again.');
  }
}

export async function openInstallPermissionSettings(): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('APK installation is only supported in the CETNova Android app.');
  }
  const packageName = Constants.expoConfig?.android?.package;
  if (!packageName) {
    throw new Error('CETNova could not determine its Android package name.');
  }

  await IntentLauncher.startActivityAsync(
    IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES,
    { data: `package:${packageName}` },
  );
}

export async function canInstallApks(): Promise<boolean> {
  return canRequestPackageInstalls();
}

export async function openApkInstaller(fileUri: string): Promise<IntentLauncher.IntentLauncherResult> {
  if (Platform.OS !== 'android') {
    throw new Error('APK installation is only supported in the CETNova Android app.');
  }

  const contentUri = await FileSystem.getContentUriAsync(fileUri);
  try {
    return await IntentLauncher.startActivityAsync(INSTALL_PACKAGE_ACTION, {
      data: contentUri,
      type: 'application/vnd.android.package-archive',
      flags: GRANT_READ_URI_PERMISSION,
    });
  } catch (error) {
    throw new Error(error instanceof Error
      ? `Android could not open the package installer: ${error.message}`
      : 'Android could not open the package installer. Try again or install the APK manually.');
  }
}
