import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { AppPalette, spacing } from '@/constants/theme';

type ChoicePillProps = {
  colors: AppPalette;
  selected: boolean;
  icon: ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
  onPress: () => void;
};

export function ChoicePill({ colors, selected, icon, label, onPress }: ChoicePillProps) {
  const styles = createStyles(colors, selected);

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.option, pressed && styles.pressed]}
    >
      <MaterialCommunityIcons name={icon} size={19} color={selected ? colors.accent : colors.muted} />
      <Text style={styles.label}>{label}</Text>
      {selected && <MaterialCommunityIcons name="check-circle" size={18} color={colors.accent} />}
    </Pressable>
  );
}

const createStyles = (colors: AppPalette, selected: boolean) => StyleSheet.create({
  option: {
    alignItems: 'center',
    backgroundColor: selected ? colors.accentSoft : colors.surface,
    borderColor: selected ? colors.accent : colors.border,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.md,
  },
  label: {
    color: colors.text,
    flex: 1,
    fontSize: 14,
    fontWeight: selected ? '700' : '500',
  },
  pressed: { opacity: 0.78 },
});
