import { Platform, requireOptionalNativeModule } from 'expo';

type ApkInstallerNativeModule = {
  canRequestPackageInstalls: () => Promise<boolean>;
  getInstalledPackageInfo: () => Promise<{
    versionName: string;
    versionCode: number;
  }>;
};

const nativeModule = Platform.OS === 'android'
  ? requireOptionalNativeModule<ApkInstallerNativeModule>('ApkInstaller')
  : null;

export const isApkInstallerAvailable = Platform.OS === 'android' && nativeModule !== null;

export async function canRequestPackageInstalls(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    throw new Error('APK installation is only supported in the Android app.');
  }
  if (!nativeModule) {
    throw new Error('The APK installer is unavailable. Install a CETNova Android build instead of Expo Go.');
  }
  return nativeModule.canRequestPackageInstalls();
}

export async function getInstalledPackageInfo(): Promise<{ versionName: string; versionCode: number }> {
  if (Platform.OS !== 'android') {
    throw new Error('Android package information is only available in the Android app.');
  }
  if (!nativeModule) {
    throw new Error('The APK installer is unavailable. Install a CETNova Android build instead of Expo Go.');
  }
  return nativeModule.getInstalledPackageInfo();
}
