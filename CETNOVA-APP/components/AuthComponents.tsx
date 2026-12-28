import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

type AuthLayoutProps = PropsWithChildren<{
  title: string;
  description: string;
  icon?: ComponentProps<typeof MaterialCommunityIcons>['name'];
  headerAction?: ReactNode;
  showAppLogo?: boolean;
}>;

export function AuthLayout({ title, description, icon = 'school-outline', headerAction, showAppLogo = false, children }: AuthLayoutProps) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            <View style={[styles.brandRow, showAppLogo && styles.brandRowWithLogo]}>
              <View style={[styles.brandIdentity, showAppLogo && styles.brandIdentityCentered]}>
                {showAppLogo ? (
                  <Image
                    source={require('../assets/brand/cetnova-logo.png')}
                    style={styles.brandLogo}
                    resizeMode="contain"
                    accessibilityLabel="CETNova app logo"
                  />
                ) : (
                  <>
                    <View style={styles.brandIcon}>
                      <MaterialCommunityIcons name={icon} size={24} color={colors.onAccent} />
                    </View>
                    <Text style={styles.brand}>CET<Text style={styles.brandAccent}>Nova</Text></Text>
                  </>
                )}
              </View>
              {headerAction ? (
                <View style={showAppLogo ? styles.logoHeaderAction : undefined}>
                  {headerAction}
                </View>
              ) : null}
            </View>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.description}>{description}</Text>
            {children}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type AuthFieldProps = TextInputProps & {
  label: string;
};

export function AuthField({ label, ...inputProps }: AuthFieldProps) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...inputProps}
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        style={[styles.input, inputProps.style]}
      />
    </View>
  );
}

type AuthButtonProps = {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  secondary?: boolean;
};

export function AuthButton({ label, onPress, loading = false, disabled = false, secondary = false }: AuthButtonProps) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const isDisabled = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        secondary ? styles.secondaryButton : styles.primaryButton,
        pressed && !isDisabled && styles.pressed,
        isDisabled && styles.disabledButton,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={secondary ? colors.accent : colors.onAccent} />
      ) : (
        <Text style={secondary ? styles.secondaryButtonText : styles.primaryButtonText}>{label}</Text>
      )}
    </Pressable>
  );
}

export function AuthError({ message }: { message: string | null }) {
  const { colors } = useAppTheme();
  if (!message) return null;
  const styles = createStyles(colors);
  return (
    <View accessibilityRole="alert" style={styles.error}>
      <MaterialCommunityIcons name="alert-circle-outline" size={19} color={colors.accent} />
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

export function AuthNotice({ message, icon = 'information-outline' }: {
  message: string;
  icon?: ComponentProps<typeof MaterialCommunityIcons>['name'];
}) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  return (
    <View style={styles.notice}>
      <MaterialCommunityIcons name={icon} size={19} color={colors.accent} />
      <Text style={styles.noticeText}>{message}</Text>
    </View>
  );
}

export function AuthLink({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.linkButton}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

export function AuthCard({ children }: PropsWithChildren) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  return <View style={styles.card}>{children}</View>;
}

export function AuthSectionTitle({ children }: PropsWithChildren) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg },
  content: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingVertical: spacing.xl,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.xl },
  brandRowWithLogo: {
    height: 180,
    justifyContent: 'flex-end',
    alignItems: 'center',
    position: 'relative',
  },
  brandIdentity: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  brandIdentityCentered: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  brandLogo: { width: '100%', maxWidth: 320, height: 150 },
  logoHeaderAction: { position: 'absolute', top: 0, right: 0 },
  brandIcon: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    backgroundColor: colors.accent,
  },
  brand: { color: colors.navy, fontSize: 21, fontWeight: '900', letterSpacing: 0.3 },
  brandAccent: { color: colors.accent },
  title: { color: colors.text, fontSize: 29, lineHeight: 36, fontWeight: '800', letterSpacing: -0.5 },
  description: { color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: spacing.sm, marginBottom: spacing.xl },
  field: { gap: spacing.xs, marginBottom: spacing.md },
  fieldLabel: { color: colors.text, fontSize: 13, fontWeight: '700' },
  input: {
    minHeight: 50,
    color: colors.text,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  primaryButton: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: 14,
    backgroundColor: colors.accent,
    marginTop: spacing.sm,
  },
  primaryButtonText: { color: colors.onAccent, fontSize: 15, fontWeight: '800' },
  secondaryButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginTop: spacing.sm,
  },
  secondaryButtonText: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  disabledButton: { opacity: 0.62 },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
    marginBottom: spacing.md,
  },
  errorText: { flex: 1, color: colors.text, fontSize: 13, lineHeight: 19 },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginTop: spacing.md,
  },
  noticeText: { flex: 1, color: colors.muted, fontSize: 12, lineHeight: 18 },
  linkButton: { alignSelf: 'center', padding: spacing.md, marginTop: spacing.sm },
  linkText: { color: colors.accent, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  card: {
    padding: spacing.lg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginBottom: spacing.md,
  },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: spacing.sm },
});
