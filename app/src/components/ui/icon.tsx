import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Text } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

const FALLBACK: Partial<Record<string, string>> = {
  'chevron.right': '›',
  ellipsis: '…',
  gearshape: '⚙︎',
  plus: '+',
  'chevron.up': '↑',
  'chevron.down': '↓',
  xmark: '×',
  checkmark: '✓',
  magnifyingglass: '⌕',
  location: '◎',
};

/** Thin SF Symbol in a theme color, with a plain text fallback off iOS. */
export function Icon({ name, size = 18, color }: { name: SymbolViewProps['name']; size?: number; color?: string }) {
  const theme = useTheme();
  const tint = color ?? theme.textSecondary;
  const key = typeof name === 'string' ? name : '';
  return (
    <SymbolView
      name={name}
      size={size}
      weight="light"
      tintColor={tint}
      fallback={<Text style={{ color: tint, fontSize: size + 2, lineHeight: size + 4 }}>{FALLBACK[key] ?? ''}</Text>}
    />
  );
}
