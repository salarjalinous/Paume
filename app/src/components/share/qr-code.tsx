import { useMemo } from 'react';
import { View } from 'react-native';
import { toQR } from 'toqr';

/** Dark modules as horizontal runs, one View per run, so a code is a few hundred Views at most. */
export type QrRun = { x: number; y: number; length: number };

/** Encodes text as a QR matrix (toqr, pure JS) and returns its size and dark runs. */
export function qrRuns(text: string): { size: number; runs: QrRun[] } {
  const cells = toQR(text);
  const size = Math.round(Math.sqrt(cells.length));
  const runs: QrRun[] = [];
  for (let y = 0; y < size; y++) {
    let start = -1;
    for (let x = 0; x <= size; x++) {
      const dark = x < size && cells[y * size + x] !== 0;
      if (dark && start < 0) start = x;
      if (!dark && start >= 0) {
        runs.push({ x: start, y, length: x - start });
        start = -1;
      }
    }
  }
  return { size, runs };
}

const QUIET = 4;

/**
 * A QR code drawn with plain Views: no native module, black on white with the standard
 * four-module quiet zone, so any camera reads it in any app theme.
 */
export function QrCode({ value, size, label, testID }: { value: string; size: number; label: string; testID?: string }) {
  const { size: n, runs } = useMemo(() => qrRuns(value), [value]);
  const cell = size / (n + QUIET * 2);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      testID={testID}
      style={{ width: size, height: size, backgroundColor: '#FFFFFF' }}>
      {runs.map((r) => (
        <View
          key={`${r.x}-${r.y}`}
          style={{
            position: 'absolute',
            left: (r.x + QUIET) * cell,
            top: (r.y + QUIET) * cell,
            width: r.length * cell + 0.5,
            height: cell + 0.5,
            backgroundColor: '#000000',
          }}
        />
      ))}
    </View>
  );
}
