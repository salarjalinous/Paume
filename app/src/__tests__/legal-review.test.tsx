/**
 * Fixes from the counsel review of 2026-12-16: sign-in terms line, OSM credit link, the report
 * promise, and the open source notices screen.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import { Linking } from 'react-native';

import OpenSourceScreen from '@/app/open-source';
import SignInScreen from '@/app/sign-in';
import { DataCredit } from '@/components/court/data-credit';
import { CATALOG_CREDIT, sourceCredit } from '@/lib/courts/describe';
import { PACKAGE_NOTICES } from '@/lib/legal/notices';
import { COMMUNITY_RULES, REPORT_PROMISE, REPORT_THANKS, ZERO_TOLERANCE } from '@/lib/social/rules';

jest.mock('@/global.css', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/lib/auth/apple', () => ({ signInWithApple: jest.fn(async () => 'canceled') }));
jest.mock('@/lib/auth/google', () => ({ signInWithGoogle: jest.fn(async () => 'canceled') }));
const mockFrom = jest.fn();
jest.mock('@/lib/supabase', () => ({ getSupabase: () => ({ from: mockFrom, auth: { getUser: jest.fn() } }) }));

let open: jest.SpyInstance;
beforeEach(() => {
  open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => open.mockRestore());

describe('sign-in', () => {
  it('says what others see, and links the terms and privacy policy under the buttons', async () => {
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    await render(<SignInScreen />);
    expect(screen.getByText(/Other people see your username and only what you choose to share\./)).toBeTruthy();
    expect(screen.queryByText(/only thing other people ever see/)).toBeNull();
    expect(screen.getByTestId('sign-in-agree')).toHaveTextContent(
      'By continuing, you agree to the Terms of use and the Privacy policy.',
    );
    await fireEvent.press(screen.getByTestId('sign-in-terms'));
    expect(open).toHaveBeenLastCalledWith('https://playpaume.com/terms');
    await fireEvent.press(screen.getByTestId('sign-in-privacy'));
    expect(open).toHaveBeenLastCalledWith('https://playpaume.com/privacy');
    expect(screen.getByTestId('sign-in-terms').props.accessibilityRole).toBe('link');
    // Until a sign-in succeeds, nothing about the agreement is stored (terms-acceptance.test.tsx).
    expect(setItem).not.toHaveBeenCalled();
    expect(mockFrom).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('OpenStreetMap credit', () => {
  it('links to openstreetmap.org/copyright wherever it names OpenStreetMap', async () => {
    await render(<DataCredit text={CATALOG_CREDIT} testID="credit" />);
    const link = screen.getByRole('link', { name: CATALOG_CREDIT });
    await fireEvent.press(link);
    expect(open).toHaveBeenCalledWith('https://www.openstreetmap.org/copyright');
  });

  it('a credit without OpenStreetMap stays plain text', async () => {
    await render(<DataCredit text={sourceCredit({ sourceName: 'nyc_parks', sourceLicense: 'NYC-Open-Data' })} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Court data from NYC Parks')).toBeTruthy();
  });
});

describe('report promise', () => {
  it('is an aim, safety first, with 911, and the terms say there is no tolerance for abuse', () => {
    expect(REPORT_PROMISE).toBe(
      'We aim to review reports within 24 hours, safety reports first. If you are in danger, call 911.',
    );
    expect(REPORT_THANKS).toBe(`Thanks for the report. ${REPORT_PROMISE}`);
    expect(ZERO_TOLERANCE).toBe('There is no tolerance for objectionable content or abusive users.');
    expect(COMMUNITY_RULES).toContain(ZERO_TOLERANCE);
    expect(COMMUNITY_RULES.join(' ')).toContain(REPORT_PROMISE);
  });

  it('no screen promises that a moderator reviews every report within a day', () => {
    const root = path.join(__dirname, '..');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__tests__') walk(p);
        } else if (/\.(ts|tsx)$/.test(e.name) && /reports? within a day/.test(fs.readFileSync(p, 'utf8'))) {
          offenders.push(path.relative(root, p));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});

describe('open source notices', () => {
  it('lists the bundled fonts with their licence, the full OFL on tap, and every package', async () => {
    await render(<OpenSourceScreen />);
    for (const f of ['EB Garamond', 'Hanken Grotesk', 'Roboto']) {
      expect(screen.getByTestId(`open-source-font-${f}`)).toHaveTextContent(/SIL Open Font License, Version 1\.1/);
    }
    expect(screen.queryByTestId('open-source-ofl')).toBeNull();
    await fireEvent.press(screen.getByTestId('open-source-ofl-toggle'));
    expect(screen.getByTestId('open-source-ofl')).toHaveTextContent(/PERMISSION & CONDITIONS/);
    expect(screen.getByTestId('open-source-counts')).toHaveTextContent(new RegExp(`^${PACKAGE_NOTICES.length} packages: MIT`));
    await fireEvent.press(screen.getByTestId('open-source-all'));
    expect(screen.getByText(/^react-native \d/)).toBeTruthy();
  });
});
