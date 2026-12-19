import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../theme/colors';

interface BrandMarkProps {
  title?: string;
  subtitle?: string;
  compact?: boolean;
  light?: boolean;
}

export function BrandMark({
  title = 'Mikey Bus',
  subtitle = 'Đặt vé nhanh, chuyến đi trọn vẹn',
  compact = false,
  light = false,
}: BrandMarkProps) {
  return (
    <View style={styles.row}>
      <View
        style={[
          styles.badge,
          compact ? styles.badgeCompact : null,
          light ? styles.badgeLight : null,
        ]}
      >
        <Text style={[styles.badgeText, compact ? styles.badgeTextCompact : null]}>M</Text>
      </View>
      <View style={styles.textColumn}>
        <Text
          style={[
            styles.title,
            light ? styles.lightText : null,
            compact ? styles.titleCompact : null,
          ]}
        >
          {title}
        </Text>
        <Text style={[styles.subtitle, light ? styles.lightSubtitle : null]}>{subtitle}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  badge: {
    minWidth: 58,
    minHeight: 58,
    borderRadius: radius.lg,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeCompact: {
    minWidth: 42,
    minHeight: 42,
    borderRadius: radius.md,
  },
  badgeLight: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
  },
  badgeText: {
    color: colors.white,
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: -1,
  },
  badgeTextCompact: {
    fontSize: 22,
  },
  textColumn: {
    flexShrink: 1,
    gap: 2,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 0.2,
    color: colors.text,
  },
  titleCompact: {
    fontSize: 22,
  },
  subtitle: {
    fontSize: 15,
    color: colors.muted,
  },
  lightText: {
    color: colors.white,
  },
  lightSubtitle: {
    color: 'rgba(255,255,255,0.82)',
  },
});

