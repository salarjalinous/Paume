import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import type { SavedCourts } from '@/hooks/use-saved-courts';
import { useTheme } from '@/hooks/use-theme';
import { NOTE_MAX, SAVED_KINDS, SAVED_LABELS, type SavedKind } from '@/lib/saved/saved';

/**
 * The court page's Save control (docs/specs/saved-courts.md): "Want to play" and
 * "Favorite", two flat blocks that toggle on their own (filled when on, like ChoiceRow), and a short note to self once the
 * court is saved. Saving a row saves its venue. Only the player sees what they saved.
 * Signed out, a tap opens sign-in. Never sends the court to analytics.
 */
export function SaveControl({
  courtId,
  venueId,
  saved,
}: {
  courtId: string;
  venueId: string | null;
  saved: SavedCourts;
}) {
  const theme = useTheme();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // Submit then blur both end an edit; only the first one saves.
  const open = useRef(false);
  const anySaved = SAVED_KINDS.some((k) => saved.isSaved(courtId, k, venueId));
  const note = saved.noteFor(courtId, venueId);

  const press = (kind: SavedKind) => {
    if (saved.status === 'signed-out') {
      router.push('/sign-in');
      return;
    }
    if (saved.status !== 'ready') return;
    void saved.toggle(courtId, kind, venueId);
  };

  const startEditing = (text: string) => {
    open.current = true;
    setDraft(text);
    setEditing(true);
  };

  const commitNote = () => {
    if (!open.current) return;
    open.current = false;
    setEditing(false);
    if (draft.trim() !== (note ?? '')) void saved.setNote(courtId, draft, venueId);
  };

  return (
    <View style={styles.wrap} testID="save-control">
      <View style={styles.row}>
        {SAVED_KINDS.map((kind) => {
          const on = saved.isSaved(courtId, kind, venueId);
          return (
            <Pressable
              key={kind}
              onPress={() => press(kind)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={SAVED_LABELS[kind]}
              accessibilityHint={
                saved.status === 'signed-out'
                  ? 'Opens sign-in to save courts'
                  : on
                    ? 'Takes this court off the list'
                    : 'Adds this court to your list. Only you see it'
              }
              testID={`save-${kind}`}
              style={({ pressed }) => [
                styles.block,
                { backgroundColor: on ? theme.text : theme.backgroundElement, opacity: pressed ? 0.85 : 1 },
              ]}>
              <ThemedText type="small" style={{ color: on ? theme.background : theme.text, fontSize: 14 }}>
                {SAVED_LABELS[kind]}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>

      {anySaved && editing ? (
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onBlur={commitNote}
          onSubmitEditing={commitNote}
          autoFocus
          maxLength={NOTE_MAX}
          returnKeyType="done"
          placeholder="A note to self, like who to bring"
          placeholderTextColor={theme.textSecondary}
          accessibilityLabel="Note to self about this court"
          style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
          testID="save-note-input"
        />
      ) : anySaved && note ? (
        <Pressable
          onPress={() => startEditing(note)}
          accessibilityRole="button"
          accessibilityHint="Edits your note"
          testID="save-note">
          <ThemedText type="small">{note}</ThemedText>
        </Pressable>
      ) : anySaved ? (
        <TextButton
          label="Add a note"
          onPress={() => startEditing('')}
          testID="save-add-note"
        />
      ) : null}

      {saved.error ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="save-error">
          Could not save. Check your connection and try again.
        </ThemedText>
      ) : anySaved ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Only you see your saved courts.
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.two },
  block: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.two,
  },
  input: {
    minHeight: 44,
    borderRadius: Radius.control,
    paddingHorizontal: 12,
    fontFamily: BrandFonts.ui,
    fontSize: 15,
  },
});
