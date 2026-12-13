import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/components/ThemeProvider';
import { useAuth } from '@/components/AuthProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function HomeScreen() {
  const { colors, colorScheme, setPreference } = useAppTheme();
  const { user } = useAuth();
  const styles = createStyles(colors);

  const toggleTheme = () => {
    setPreference(colorScheme === 'dark' ? 'light' : 'dark');
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>CET<Text style={styles.brandAccent}>NOVA</Text></Text>
            <Text style={styles.tagline}>LEARN. PREPARE. EXCEL.</Text>
          </View>
          <Pressable
            accessibilityLabel={`Switch to ${colorScheme === 'dark' ? 'light' : 'dark'} theme`}
            accessibilityRole="button"
            onPress={toggleTheme}
            style={({ pressed }) => [styles.themeButton, pressed && styles.pressed]}
          >
            <MaterialCommunityIcons
              name={colorScheme === 'dark' ? 'white-balance-sunny' : 'moon-waning-crescent'}
              size={21}
              color={colors.text}
            />
          </Pressable>
        </View>

        <View style={styles.intro}>
          <Text style={styles.eyebrow}>YOUR CET COMPANION</Text>
          <Text style={styles.title}>Welcome back, {user?.name?.split(' ')[0] ?? 'student'}.</Text>
          <Text style={styles.description}>
            Your CETNova study space, designed for learning on the go.
          </Text>
        </View>

        <View style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <MaterialCommunityIcons name="school-outline" size={23} color={colors.onAccent} />
          </View>
          <Text style={styles.heroLabel}>YOUR STUDENT SPACE</Text>
          <Text style={styles.heroTitle}>Everything in one place.</Text>
          <Text style={styles.heroDescription}>
            Assigned examinations and results will appear here when the existing student APIs are connected.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.navigate('/(tabs)/exams')}
            style={({ pressed }) => [styles.heroAction, pressed && styles.pressed]}
          >
            <Text style={styles.heroActionText}>Explore examinations</Text>
            <MaterialCommunityIcons name="arrow-right" size={18} color={colors.navy} />
          </Pressable>
        </View>

        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Quick access</Text>
          <Text style={styles.sectionCaption}>Your learning tools</Text>
        </View>

        <View style={styles.quickLinks}>
          <QuickLink
            colors={colors}
            icon="clipboard-text-outline"
            title="Examinations"
            detail="View assigned tests"
            onPress={() => router.navigate('/(tabs)/exams')}
          />
          <QuickLink
            colors={colors}
            icon="chart-box-outline"
            title="Results"
            detail="Review your progress"
            onPress={() => router.navigate('/(tabs)/results')}
          />
          <QuickLink
            colors={colors}
            icon="account-outline"
            title="Profile"
            detail="Account and appearance"
            onPress={() => router.navigate('/(tabs)/profile')}
          />
        </View>

        <Text style={styles.note}>
          This app is being built as a companion to your existing CETNova account.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

type QuickLinkProps = {
  colors: AppPalette;
  icon: ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  detail: string;
  onPress: () => void;
};

function QuickLink({ colors, icon, title, detail, onPress }: QuickLinkProps) {
  const styles = createStyles(colors);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.quickLink, pressed && styles.pressed]}
    >
      <View style={styles.quickIcon}>
        <MaterialCommunityIcons name={icon} size={21} color={colors.accent} />
      </View>
      <View style={styles.quickCopy}>
        <Text style={styles.quickTitle}>{title}</Text>
        <Text style={styles.quickDetail}>{detail}</Text>
      </View>
      <MaterialCommunityIcons name="chevron-right" size={20} color={colors.muted} />
    </Pressable>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brand: {
    color: colors.navy,
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  brandAccent: {
    color: colors.accent,
  },
  tagline: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginTop: 1,
  },
  themeButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  intro: {
    marginTop: spacing.xl,
    marginBottom: spacing.lg,
  },
  eyebrow: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginBottom: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: 31,
    lineHeight: 38,
    fontWeight: '800',
    letterSpacing: -0.7,
    maxWidth: 500,
  },
  description: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    marginTop: spacing.sm,
    maxWidth: 440,
  },
  heroCard: {
    borderRadius: 26,
    backgroundColor: colors.navy,
    padding: spacing.xl,
    overflow: 'hidden',
  },
  heroIcon: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  heroLabel: {
    color: '#FFD4C8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.25,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 23,
    lineHeight: 29,
    fontWeight: '800',
    marginTop: spacing.sm,
  },
  heroDescription: {
    color: '#D5DBE7',
    fontSize: 14,
    lineHeight: 21,
    marginTop: spacing.sm,
    maxWidth: 450,
  },
  heroAction: {
    alignSelf: 'flex-start',
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: '#FFF8F3',
    borderRadius: 14,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.lg,
  },
  heroActionText: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '700',
  },
  sectionHeading: {
    marginTop: spacing.xxl,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '800',
  },
  sectionCaption: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 3,
  },
  quickLinks: {
    gap: spacing.sm,
  },
  quickLink: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 18,
  },
  quickIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickCopy: {
    flex: 1,
    gap: 3,
  },
  quickTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  quickDetail: {
    color: colors.muted,
    fontSize: 12,
  },
  note: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
});
