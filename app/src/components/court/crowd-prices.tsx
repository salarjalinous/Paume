import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { crowdPriceLine, parseDollars, reportPrice, type CourtReports } from '@/lib/courts/reports';

type Props = {
  reports: CourtReports | null;
  onChanged: () => void;
  now?: Date;
};

type Peak = 'peak' | 'off_peak';
const PEAK: readonly { id: Peak; label: string }[] = [
  { id: 'peak', label: 'Peak' },
  { id: 'off_peak', label: 'Off peak' },
];

/**
 * "What players paid", beside the venue's published prices at pay-and-play venues
 * (docs/specs/court-reports.md): a median from 3 or more players with how many and the latest
 * day, never a price list and never in place of the venue's own prices (Rule 2). A player who
 * checked in here in the last week can say what one court hour cost.
 */
export function CrowdPrices({ reports, onChanged, now }: Props) {
  const theme = useTheme();
  const [amount, setAmount] = useState('');
  const [peak, setPeak] = useState<Peak | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!reports?.paid) return null;
  const checkinId = reports.mine?.priceCheckinId ?? null;
  if (!reports.prices.length && !checkinId) return null;

  async function save() {
    const cents = parseDollars(amount);
    if (busy || !checkinId) return;
    if (cents === null || !peak) {
      setMessage('Enter what one court hour cost, from $5 to $500, and pick peak or off peak.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await reportPrice(checkinId, cents, peak === 'peak');
      track('court_report_sent', { kind: 'price' });
      setAmount('');
      setPeak(null);
      setMessage('Thanks. Prices show once 3 players have reported.');
      onChanged();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'That did not go through. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrap} testID="court-crowd-prices">
      {reports.prices.map((p) => (
        <ThemedText key={p.peak ? 'peak' : 'off'} type="small" testID={`court-crowd-price-${p.peak ? 'peak' : 'off'}`}>
          {crowdPriceLine(p, now)}
        </ThemedText>
      ))}
      {reports.prices.length ? (
        <ThemedText type="caption" themeColor="textSecondary">
          What players say they paid, not the venue&apos;s price.
        </ThemedText>
      ) : null}
      {checkinId ? (
        <View style={styles.form} testID="court-price-form">
          <ThemedText type="smallBold">What did one court hour cost you?</ThemedText>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            maxLength={7}
            placeholder="$ per court hour"
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel="What one court hour cost, in dollars"
            style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
            testID="court-price-input"
          />
          <ChoiceRow label="Peak or off peak" options={PEAK} value={peak} onChange={setPeak} testID="court-price-peak" />
          <TextButton label="Save price" onPress={() => void save()} testID="court-price-save" />
        </View>
      ) : null}
      {message ? (
        <ThemedText type="caption" themeColor="textSecondary" accessibilityLiveRegion="polite" testID="court-price-message">
          {message}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two, marginTop: Spacing.three },
  form: { gap: Spacing.two },
  input: { minHeight: 44, borderRadius: Radius.control, paddingHorizontal: Spacing.three, fontSize: 16 },
});
