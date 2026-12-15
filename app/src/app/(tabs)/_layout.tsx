import AppTabs, { FIRST_TAB } from '@/components/app-tabs';

// Android's back button and a tab hidden remotely lead to the first tab (Home). The first
// screen at launch is set by the launch URL instead: see app/+native-intent.tsx.
export const unstable_settings = { anchor: FIRST_TAB };

export default function TabsLayout() {
  return <AppTabs />;
}
