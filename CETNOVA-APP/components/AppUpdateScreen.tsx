import { MaterialCommunityIcons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthButton, AuthError, AuthNotice } from '@/components/AuthComponents';
import { useAppTheme } from '@/components/ThemeProvider';
import { useAppUpdates } from '@/components/AppUpdateProvider';
import { getInstalledPackageInfo, isApkInstallerAvailable } from '@/modules/apk-installer/src';
import type { AppRelease } from '@/services/appUpdates';
import { compareAppVersions } from '@/services/appUpdates';
import {
  canInstallApks,
  downloadUpdateApk,
  openApkInstaller,
  openInstallPermissionSettings,
} from '@/services/apkInstaller';
import type { ApkDownloadProgress } from '@/services/apkInstaller';
import { AppPalette, spacing } from '@/constants/theme';
import { ResultCode } from 'expo-intent-launcher';

type AppUpdateScreenProps = {
  forcedRelease?: AppRelease;
};

type CheckState = 'idle' | 'checking' | 'update-available' | 'up-to-date' | 'installed-newer';
type OperationState = 'idle' | 'downloading' | 'requesting-permission' | 'opening-installer';

export function AppUpdateScreen({ forcedRelease }: AppUpdateScreenProps) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { refreshLatestRelease, optionalRelease, startupCheckError } = useAppUpdates();
  const fallbackVersion = Constants.expoConfig?.version ?? 'unknown';
  const [installedVersion, setInstalledVersion] = useState(fallbackVersion);
  const initialRelease = forcedRelease ?? optionalRelease;
  const [release, setRelease] = useState<AppRelease | null>(initialRelease);
  const [checkState, setCheckState] = useState<CheckState>(initialRelease ? 'update-available' : 'idle');
  const [operation, setOperation] = useState<OperationState>('idle');
  const [progress, setProgress] = useState<ApkDownloadProgress | null>(null);
  const [downloadedApkUri, setDownloadedApkUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isBusy = checkState === 'checking' || operation !== 'idle';
  const updateAvailable = Boolean(
    release
    && installedVersion !== 'unknown'
    && compareAppVersions(installedVersion, release.version) < 0,
  );

  useEffect(() => {
    let isMounted = true;
    const initialize = async () => {
      let actualVersion = fallbackVersion;
      try {
        if (Platform.OS === 'android' && isApkInstallerAvailable) {
          actualVersion = (await getInstalledPackageInfo()).versionName;
        }
      } catch (versionError) {
        console.warn('CETNova could not read the installed Android package version.', versionError);
      }
      if (!isMounted) return;
      setInstalledVersion(actualVersion);
      setCheckState('checking');
      setError(null);
      try {
        const latest = forcedRelease ?? await refreshLatestRelease(true);
        if (!isMounted) return;
        setRelease(latest);
        const comparison = compareAppVersions(actualVersion, latest.version);
        setCheckState(comparison < 0 ? 'update-available' : comparison === 0 ? 'up-to-date' : 'installed-newer');
      } catch (checkError) {
        if (!isMounted) return;
        setCheckState('idle');
        setError(checkError instanceof Error ? checkError.message : 'Could not check for app updates.');
      }
    };
    void initialize();
    return () => {
      isMounted = false;
    };
  }, [forcedRelease, refreshLatestRelease]);

  const checkForUpdates = async () => {
    setCheckState('checking');
    setError(null);
    setNotice(null);
    try {
      const latest = await refreshLatestRelease(true);
      setRelease(latest);
      if (installedVersion === 'unknown') {
        throw new Error('CETNova could not read the installed app version.');
      }
      const comparison = compareAppVersions(installedVersion, latest.version);
      setCheckState(comparison < 0 ? 'update-available' : comparison === 0 ? 'up-to-date' : 'installed-newer');
    } catch (checkError) {
      setCheckState('idle');
      setError(checkError instanceof Error ? checkError.message : 'Could not check for app updates.');
    }
  };

  const installDownloadedApk = async (fileUri: string) => {
    setError(null);
    setNotice(null);
    try {
      if (!(await canInstallApks())) {
        setOperation('requesting-permission');
        await openInstallPermissionSettings();
        if (!(await canInstallApks())) {
          throw new Error('Allow CETNova to install unknown apps in Android settings, then tap Install Downloaded Update.');
        }
      }

      setOperation('opening-installer');
      const result = await openApkInstaller(fileUri);
      if (result.resultCode === ResultCode.Canceled) {
        setNotice('The installer was closed. Your downloaded APK is ready; tap Install Downloaded Update to try again.');
      } else {
        const packageInfo = await getInstalledPackageInfo();
        setInstalledVersion(packageInfo.versionName);
        if (packageInfo.versionName === release?.version) {
          setDownloadedApkUri(null);
          setCheckState('up-to-date');
          setNotice('The update was installed successfully.');
        } else {
          setNotice('Android returned from the installer, but the update was not confirmed. Your downloaded APK is still ready.');
        }
      }
    } catch (installError) {
      setError(installError instanceof Error ? installError.message : 'Could not start Android package installation.');
    } finally {
      setOperation('idle');
    }
  };

  const openDevelopers = async () => {
    setError(null);
    try {
      await Linking.openURL('http://cetnova.vercel.app/');
    } catch (linkError) {
      setError(linkError instanceof Error ? linkError.message : 'Could not open the Developers page.');
    }
  };

  const downloadAndInstall = async () => {
    if (!release || !updateAvailable) return;
    if (Platform.OS !== 'android') {
      setError('Downloading and installing APK updates is supported only in the Android app.');
      return;
    }

    setError(null);
    setNotice(null);
    setProgress(null);
    setOperation('downloading');
    try {
      const fileUri = await downloadUpdateApk(release.apk, release.version, setProgress);
      setDownloadedApkUri(fileUri);
      setOperation('idle');
      await installDownloadedApk(fileUri);
    } catch (downloadError) {
      setOperation('idle');
      setError(downloadError instanceof Error ? downloadError.message : 'Could not download the update.');
    }
  };

  const progressPercent = progress && progress.totalBytes > 0
    ? Math.min(100, Math.round(progress.bytesWritten / progress.totalBytes * 100))
    : null;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {!forcedRelease ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Settings"
            onPress={() => router.back()}
            style={styles.backButton}
          >
            <MaterialCommunityIcons name="arrow-left" size={20} color={colors.text} />
            <Text style={styles.backText}>Settings</Text>
          </Pressable>
        ) : null}

        <View style={styles.heading}>
          <View style={styles.icon}>
            <MaterialCommunityIcons name="cellphone-arrow-down" size={25} color={colors.accent} />
          </View>
          <Text style={styles.eyebrow}>SETTINGS</Text>
          <Text style={styles.title}>{forcedRelease?.mandatory ? 'Required Security Update' : 'App Update'}</Text>
          <Text style={styles.description}>
            Check for the latest CETNova Android version and security fixes.
          </Text>
        </View>

        <View style={styles.versionCard}>
          <Text style={styles.versionLabel}>Current version</Text>
          <Text style={styles.versionValue}>{installedVersion}</Text>
          {release && updateAvailable ? (
            <>
              <View style={styles.divider} />
              <Text style={styles.versionLabel}>Latest version</Text>
              <Text style={styles.versionValue}>{release.version}</Text>
            </>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Developers"
          onPress={() => void openDevelopers()}
          style={styles.developerMenu}
        >
          <MaterialCommunityIcons name="account-group-outline" size={22} color={colors.accent} />
          <Text style={styles.developerMenuText}>DEVELOPERS</Text>
          <MaterialCommunityIcons name="chevron-right" size={22} color={colors.muted} />
        </Pressable>

        {release && updateAvailable ? (
          <View style={styles.releaseCard}>
            <View style={styles.releaseTitleRow}>
              <Text style={styles.releaseTitle}>{release.title}</Text>
              {release.mandatory ? (
                <View style={styles.mandatoryBadge}>
                  <Text style={styles.mandatoryText}>REQUIRED</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.releaseNotes}>
              {release.notes.trim() || 'No release notes were provided.'}
            </Text>
            <Text style={styles.downloadSize}>
              APK size: {(release.apk.size / (1024 * 1024)).toFixed(1)} MB
            </Text>
          </View>
        ) : null}

        {checkState === 'up-to-date' ? (
          <AuthNotice message="You are using the latest version" icon="check-circle-outline" />
        ) : null}
        {checkState === 'installed-newer' ? (
          <AuthNotice message="This installed version is newer than the latest published release." icon="check-circle-outline" />
        ) : null}
        {forcedRelease?.mandatory ? (
          <AuthNotice
            message="This critical security update is required before you can continue using CETNova."
            icon="alert-circle-outline"
          />
        ) : null}

        {startupCheckError && !forcedRelease && checkState === 'idle' ? (
          <AuthNotice message={startupCheckError} icon="alert-outline" />
        ) : null}
        <AuthError message={error} />

        {operation === 'downloading' ? (
          <View style={styles.progressCard} accessibilityRole="progressbar">
            <Text style={styles.progressTitle}>
              {progressPercent === null ? 'Downloading update…' : `Downloading update… ${progressPercent}%`}
            </Text>
            <View style={styles.progressTrack}>
              {progressPercent === null ? (
                <ActivityIndicator color={colors.accent} />
              ) : (
                <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
              )}
            </View>
            {progress && progress.totalBytes > 0 ? (
              <Text style={styles.progressDetail}>
                {(progress.bytesWritten / (1024 * 1024)).toFixed(1)} of {(progress.totalBytes / (1024 * 1024)).toFixed(1)} MB
              </Text>
            ) : null}
          </View>
        ) : null}

        {operation === 'requesting-permission' ? (
          <AuthNotice message="Allow CETNova to install apps from this source in Android settings, then return here." />
        ) : null}
        {operation === 'opening-installer' ? (
          <AuthNotice message="Android’s package installer is open. Review the app details and confirm installation there." />
        ) : null}

        {release && updateAvailable && downloadedApkUri && operation === 'idle' ? (
          <AuthButton
            label="Install Downloaded Update"
            onPress={() => void installDownloadedApk(downloadedApkUri)}
            secondary
          />
        ) : null}

        {forcedRelease?.mandatory ? (
          <AuthButton
            label="Check for Updates"
            onPress={() => void checkForUpdates()}
            loading={checkState === 'checking'}
            disabled={isBusy}
            secondary
          />
        ) : null}

        {updateAvailable && release ? (
          <AuthButton
            label={operation === 'downloading' ? 'Downloading…' : 'Download Update'}
            onPress={() => void downloadAndInstall()}
            loading={operation === 'downloading'}
            disabled={isBusy || !isApkInstallerAvailable}
          />
        ) : checkState !== 'up-to-date' && checkState !== 'installed-newer' ? (
          <AuthButton
            label="Check for Updates"
            onPress={() => void checkForUpdates()}
            loading={checkState === 'checking'}
            disabled={isBusy}
          />
        ) : null}

        {!isApkInstallerAvailable ? (
          <Text style={styles.platformNote}>
            APK installation requires a CETNova Android build; it is unavailable in Expo Go and web.
          </Text>
        ) : null}
        <Text style={styles.securityNote}>
          CETNova will open Android’s package installer. Android requires your confirmation; updates are never installed silently.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  developerMenu: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  developerMenuText: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  backButton: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm },
  backText: { color: colors.text, fontSize: 14, fontWeight: '700' },
  heading: { alignItems: 'center', marginTop: spacing.xl, marginBottom: spacing.xl },
  icon: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: colors.accentSoft,
    marginBottom: spacing.md,
  },
  eyebrow: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 28, fontWeight: '800', textAlign: 'center', marginTop: spacing.xs },
  description: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: spacing.sm },
  versionCard: {
    padding: spacing.lg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  versionLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  versionValue: { color: colors.text, fontSize: 18, fontWeight: '800', marginTop: spacing.xs },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.md },
  releaseCard: {
    padding: spacing.lg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginTop: spacing.md,
  },
  releaseTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  releaseTitle: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '800' },
  mandatoryBadge: { borderRadius: 8, backgroundColor: colors.accentSoft, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  mandatoryText: { color: colors.accent, fontSize: 10, fontWeight: '900' },
  releaseNotes: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: spacing.md },
  downloadSize: { color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: spacing.md },
  progressCard: {
    padding: spacing.lg,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: spacing.md,
  },
  progressTitle: { color: colors.text, fontSize: 13, fontWeight: '700' },
  progressTrack: {
    height: 10,
    alignItems: 'flex-start',
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: 5,
    backgroundColor: colors.background,
    marginTop: spacing.md,
  },
  progressFill: { height: 10, borderRadius: 5, backgroundColor: colors.accent },
  progressDetail: { color: colors.muted, fontSize: 11, marginTop: spacing.sm },
  platformNote: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: spacing.md },
  securityNote: { color: colors.muted, fontSize: 11, lineHeight: 17, textAlign: 'center', marginTop: spacing.lg },
});
