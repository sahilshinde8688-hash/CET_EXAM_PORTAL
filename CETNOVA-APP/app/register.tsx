import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { AuthButton, AuthError, AuthField, AuthLayout, AuthLink, AuthNotice } from '@/components/AuthComponents';
import { useAuth } from '@/components/AuthProvider';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';
import type { RegistrationInput } from '@/services/apiClient';

const branches: RegistrationInput['branch'][] = ['Byculla', 'Worli', 'Prabhadevi'];
const batches: RegistrationInput['batch'][] = [1, 2];
const classLevels: RegistrationInput['classLevel'][] = ['Class 11', 'Class 12'];

export default function RegisterScreen() {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { register } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [branch, setBranch] = useState<RegistrationInput['branch'] | ''>('');
  const [batch, setBatch] = useState<RegistrationInput['batch'] | null>(null);
  const [classLevel, setClassLevel] = useState<RegistrationInput['classLevel'] | ''>('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!name.trim() || !email.trim() || !phone.trim() || !branch || !batch || !classLevel) {
      setError('Complete all required fields before submitting.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      await register({ name: name.trim(), email: email.trim(), phone: phone.trim(), branch, batch, classLevel });
      setSubmitted(true);
    } catch (registrationError) {
      setError(registrationError instanceof Error ? registrationError.message : 'Unable to submit your request.');
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <AuthLayout title="Request received" description="Your CETNova account request has been submitted.">
        <AuthNotice
          icon="check-circle-outline"
          message="Your account is pending administrator approval. Check your email for credentials once the center approves your request."
        />
        <AuthButton label="Return to sign in" onPress={() => router.replace('./login')} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Request an account" description="Create a student account request for your learning center.">
      <AuthError message={error} />
      <AuthField
        label="Full name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        autoCapitalize="words"
        maxLength={100}
        returnKeyType="next"
      />
      <AuthField
        label="Email address"
        value={email}
        onChangeText={setEmail}
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        returnKeyType="next"
      />
      <AuthField
        label="Phone number"
        value={phone}
        onChangeText={setPhone}
        autoComplete="tel"
        keyboardType="phone-pad"
        maxLength={20}
        returnKeyType="done"
      />

      <Text style={styles.groupLabel}>Learning center</Text>
      <View style={styles.choiceRow}>
        {branches.map(value => (
          <Choice
            key={value}
            label={value}
            selected={branch === value}
            onPress={() => setBranch(value)}
            colors={colors}
          />
        ))}
      </View>

      <Text style={styles.groupLabel}>Academic batch</Text>
      <View style={styles.choiceRow}>
        {batches.map(value => (
          <Choice
            key={value}
            label={`Batch ${value}`}
            selected={batch === value}
            onPress={() => setBatch(value)}
            colors={colors}
          />
        ))}
      </View>

      <Text style={styles.groupLabel}>Class</Text>
      <View style={styles.choiceRow}>
        {classLevels.map(value => (
          <Choice
            key={value}
            label={value}
            selected={classLevel === value}
            onPress={() => setClassLevel(value)}
            colors={colors}
          />
        ))}
      </View>

      <AuthButton
        label="Submit account request"
        onPress={() => void submit()}
        loading={loading}
        disabled={!name.trim() || !email.trim() || !phone.trim() || !branch || !batch || !classLevel}
      />
      <AuthLink label="Already have an account? Sign in" onPress={() => router.replace('./login')} />
      <AuthNotice message="Account requests remain pending until approved by your CETNova administrator." />
    </AuthLayout>
  );
}

function Choice({ label, selected, onPress, colors }: {
  label: string;
  selected: boolean;
  onPress: () => void;
  colors: AppPalette;
}) {
  const styles = createStyles(colors);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  groupLabel: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: spacing.sm },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg },
  choice: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  choiceSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  choiceText: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  choiceTextSelected: { color: colors.accent },
});
