import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import type { AppStackParamList } from '../navigation/types';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { logout, selectCurrentUser } from '../store/authSlice';
import { colors, radius, spacing } from '../theme/colors';

interface AccountQuickActionsProps {
  light?: boolean;
}

export function AccountQuickActions({ light = false }: AccountQuickActionsProps) {
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const dispatch = useAppDispatch();
  const user = useAppSelector(selectCurrentUser);

  const openProfile = () => {
    if (!user) {
      navigation.navigate('Login');
      return;
    }

    if (user.ten_vai_tro === 'TAI_XE') {
      navigation.navigate('DriverTabs', { screen: 'DriverProfile' });
      return;
    }

    navigation.navigate('PassengerTabs', { screen: 'Profile' });
  };

  const confirmLogout = () => {
    Alert.alert('Đăng xuất', 'Bạn có chắc muốn đăng xuất khỏi ứng dụng?', [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Đăng xuất',
        style: 'destructive',
        onPress: () => {
          void dispatch(logout());
        },
      },
    ]);
  };

  return (
    <View style={styles.group}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Mở hồ sơ"
        hitSlop={8}
        onPress={openProfile}
        style={({ pressed }) => [
          styles.button,
          light ? styles.buttonLight : null,
          pressed ? styles.pressed : null,
        ]}
      >
        <Ionicons
          name="person-circle-outline"
          size={22}
          color={light ? colors.white : colors.brand}
        />
      </Pressable>

      {user ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Đăng xuất"
          hitSlop={8}
          onPress={confirmLogout}
          style={({ pressed }) => [
            styles.button,
            light ? styles.buttonLight : null,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons name="log-out-outline" size={21} color={light ? colors.white : colors.danger} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  button: {
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brandSoft,
  },
  buttonLight: {
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  pressed: {
    opacity: 0.72,
  },
});
