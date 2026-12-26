import { Platform, requireOptionalNativeModule } from 'expo';
import * as NavigationBar from 'expo-navigation-bar';
import * as ScreenCapture from 'expo-screen-capture';

export type ExamSecurityEvent = {
  type: 'screenshot_detected' | 'screen_recording_detected' | 'screen_recording_stopped';
};

type ExamKioskNativeModule = {
  startExamSecurity: () => Promise<boolean>;
  stopExamSecurity: () => Promise<boolean>;
  startExamKiosk: () => Promise<boolean>;
  stopExamKiosk: () => Promise<boolean>;
  addListener: (
    eventName: 'onExamSecurityEvent',
    listener: (event: ExamSecurityEvent) => void,
  ) => { remove: () => void };
};

const nativeModule = Platform.OS === 'android'
  ? requireOptionalNativeModule<ExamKioskNativeModule>('ExamKiosk')
  : null;
export function addExamSecurityEventListener(
  listener: (event: ExamSecurityEvent) => void,
): { remove: () => void } {
  if (nativeModule) return nativeModule.addListener('onExamSecurityEvent', listener);
  if (Platform.OS === 'ios') {
    return ScreenCapture.addScreenshotListener(() => listener({ type: 'screenshot_detected' }));
  }
  return { remove: () => undefined };
}

export async function startExamKiosk(): Promise<boolean> {
  if (Platform.OS === 'android' && !nativeModule) {
    throw new Error('The secure Android exam module is unavailable. Install the CETNova development build to start an exam.');
  }
  if (nativeModule) {
    try {
      await nativeModule.startExamSecurity();
    } catch (error) {
      await nativeModule.stopExamSecurity();
      throw error;
    }
  }
  if (Platform.OS === 'ios') {
    try {
      await ScreenCapture.preventScreenCaptureAsync('cetnova-active-exam');
      await ScreenCapture.enableAppSwitcherProtectionAsync();
    } catch (error) {
      await ScreenCapture.allowScreenCaptureAsync('cetnova-active-exam');
      throw error;
    }
  }
  const kioskLocked = nativeModule ? await nativeModule.startExamKiosk() : false;
  await hideExamSystemBars();
  return kioskLocked;
}

export async function hideExamSystemBars(): Promise<void> {
  if (Platform.OS === 'android') {
    await NavigationBar.setVisibilityAsync('hidden');
  }
}

export async function stopExamKiosk(kioskLocked: boolean): Promise<void> {
  try {
    if (nativeModule && kioskLocked) await nativeModule.stopExamKiosk();
  } finally {
    try {
      if (nativeModule) await nativeModule.stopExamSecurity();
      if (Platform.OS === 'ios') {
        await ScreenCapture.allowScreenCaptureAsync('cetnova-active-exam');
        await ScreenCapture.disableAppSwitcherProtectionAsync();
      }
    } finally {
      if (Platform.OS === 'android') {
        await NavigationBar.setVisibilityAsync('visible');
      }
    }
  }
}
