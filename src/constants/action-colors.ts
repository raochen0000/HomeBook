import { Color } from 'expo-router';
import { Platform } from 'react-native';

/** 危险操作使用 iOS 系统动态红，其他平台使用红色回退。 */
export const dangerActionColor = Platform.OS === 'ios' ? Color.ios.systemRed : '#D84037';
