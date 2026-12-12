import React from 'react';
import { View } from 'react-native';
import { useAssets } from 'expo-asset';
import { SvgUri } from 'react-native-svg';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

// Original 24 × 24 Figma N13 assets; also used unchanged by the web profile.
const assets = {
  profile: require('../../assets/figma/account/profile.svg'),
  services: require('../../assets/figma/account/services.svg'),
  people: require('../../assets/figma/account/people.svg'),
  social: require('../../assets/figma/account/social.svg'),
  arrow: require('../../assets/figma/account/arrow.svg'),
  calendar: require('../../assets/figma/account/calendar.svg'),
  course: require('../../assets/figma/account/course.svg'),
} as const;

export type FigmaAccountIconName = keyof typeof assets;

export function FigmaAccountIcon({ name }: { name: FigmaAccountIconName }) {
  useThemeVersion();
  // Expo resolves bundled Android resources to a readable local file before SvgUri parses it.
  const [loaded] = useAssets(assets[name]);
  const asset = loaded?.[0];
  return <View accessibilityElementsHidden aria-hidden importantForAccessibility="no-hide-descendants"
    style={{ width: 24, height: 24, borderRadius: theme.radius.xs,
      backgroundColor: theme.mode === 'dark' ? theme.colors.text : 'transparent' }}>
    <SvgUri uri={asset?.localUri ?? asset?.uri ?? null} />
  </View>;
}
