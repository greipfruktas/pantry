import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { normalizeIngredientName } from '@/src/domain/ingredients';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { AppText } from '@/src/ui/Text';

export interface PhotoCandidate {
  name: string;
  confidence: number;
}

export interface PhotoConfirmationScreenProps {
  addingPhoto?: boolean;
  candidates: PhotoCandidate[];
  error?: string | null;
  onCandidatesChange?: (candidates: PhotoCandidate[]) => void;
  onChooseAnotherPhoto?: () => void;
  onCancel?: () => void;
  onConfirm: (items: IngredientInput[]) => void;
  onTakeAnotherPhoto?: () => void;
}

interface EditableCandidate extends PhotoCandidate {
  id: number;
}

function confirmedIngredients(candidates: EditableCandidate[]): IngredientInput[] {
  const unique = new Map<string, IngredientInput>();
  for (const candidate of candidates) {
    const name = candidate.name.trim();
    const normalized = normalizeIngredientName(name);
    if (normalized && !unique.has(normalized)) unique.set(normalized, { name });
  }
  return [...unique.values()];
}

export function PhotoConfirmationScreen({
  addingPhoto = false,
  candidates,
  error,
  onCandidatesChange,
  onChooseAnotherPhoto,
  onCancel,
  onConfirm,
  onTakeAnotherPhoto,
}: PhotoConfirmationScreenProps) {
  const [items, setItems] = useState<EditableCandidate[]>(() => (
    candidates.map((candidate, id) => ({ ...candidate, id }))
  ));
  const [nextId, setNextId] = useState(candidates.length);
  const [newName, setNewName] = useState('');
  const confirmed = confirmedIngredients(items);
  const trimmedNewName = newName.trim();

  function commitItems(next: EditableCandidate[]) {
    setItems(next);
    onCandidatesChange?.(next.map(({ confidence, name }) => ({ confidence, name })));
  }

  function rename(id: number, name: string) {
    commitItems(items.map((candidate) => (
      candidate.id === id ? { ...candidate, name } : candidate
    )));
  }

  function remove(id: number) {
    commitItems(items.filter((candidate) => candidate.id !== id));
  }

  function add() {
    if (!trimmedNewName) return;
    commitItems([
      ...items,
      { confidence: 1, id: nextId, name: trimmedNewName },
    ]);
    setNextId((current) => current + 1);
    setNewName('');
  }

  return (
    <View accessibilityLabel="Review recognized ingredients" style={styles.card}>
      <View style={styles.header}>
        <AppText accessibilityRole="header" variant="label">Check the photo results</AppText>
        <AppText color="muted">
          Rename, remove, or add anything we missed. Nothing is added until you confirm.
        </AppText>
      </View>

      {onTakeAnotherPhoto || onChooseAnotherPhoto ? (
        <View style={styles.scanActions}>
          {onTakeAnotherPhoto ? (
            <AppButton
              accessibilityLabel="Add another photo with camera"
              disabled={addingPhoto}
              onPress={onTakeAnotherPhoto}
              style={styles.scanButton}
            >
              Take another
            </AppButton>
          ) : null}
          {onChooseAnotherPhoto ? (
            <AppButton
              accessibilityLabel="Add another photo from library"
              disabled={addingPhoto}
              onPress={onChooseAnotherPhoto}
              style={styles.scanButton}
            >
              Choose another
            </AppButton>
          ) : null}
        </View>
      ) : null}

      {addingPhoto ? (
        <AppText accessibilityLiveRegion="polite" color="muted">
          Recognizing added photo…
        </AppText>
      ) : null}

      {error ? (
        <View accessibilityRole="alert">
          <AppText>{error}</AppText>
        </View>
      ) : null}

      {items.length === 0 ? (
        <View accessibilityRole="alert" style={styles.emptyState}>
          <AppText color="muted">
            No ingredients recognized yet. Try another angle or add an ingredient below.
          </AppText>
        </View>
      ) : null}

      {items.map((candidate, index) => (
        <View key={candidate.id} style={styles.candidate}>
          <TextInput
            accessibilityLabel={`Ingredient ${index + 1} name`}
            onChangeText={(name) => rename(candidate.id, name)}
            style={styles.input}
            value={candidate.name}
          />
          <View style={styles.candidateMeta}>
            <AppText color="muted">
              {candidate.confidence >= 1
                ? 'Added manually'
                : `${Math.round(candidate.confidence * 100)}% confidence`}
            </AppText>
            <Pressable
              accessibilityLabel={`Remove ${candidate.name.trim() || `ingredient ${index + 1}`}`}
              accessibilityRole="button"
              onPress={() => remove(candidate.id)}
              style={styles.removeButton}
            >
              <AppText variant="label">Remove</AppText>
            </Pressable>
          </View>
        </View>
      ))}

      <View style={styles.addRow}>
        <TextInput
          accessibilityLabel="Add another ingredient"
          onChangeText={setNewName}
          onSubmitEditing={add}
          placeholder="Add anything we missed"
          returnKeyType="done"
          style={styles.input}
          value={newName}
        />
        <AppButton
          accessibilityLabel={trimmedNewName
            ? `Add ${trimmedNewName} to recognized ingredients`
            : 'Add recognized ingredient'}
          disabled={!trimmedNewName}
          onPress={add}
        >
          Add
        </AppButton>
      </View>

      <View style={styles.actions}>
        {onCancel ? (
          <Pressable
            accessibilityLabel="Cancel photo results"
            accessibilityRole="button"
            onPress={onCancel}
            style={styles.cancelButton}
          >
            <AppText variant="label">Cancel</AppText>
          </Pressable>
        ) : null}
        <AppButton
          accessibilityLabel={`Use ${confirmed.length} ${confirmed.length === 1 ? 'ingredient' : 'ingredients'}`}
          disabled={confirmed.length === 0}
          onPress={() => onConfirm(confirmed)}
          style={styles.confirmButton}
        >
          Use ingredients
        </AppButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.medium,
    padding: tokens.spacing.medium,
  },
  header: { gap: tokens.spacing.xsmall },
  candidate: { gap: tokens.spacing.xsmall },
  candidateMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  input: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    flex: 1,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  removeButton: {
    alignItems: 'center',
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  scanActions: { flexDirection: 'row', gap: tokens.spacing.small },
  scanButton: { flex: 1 },
  emptyState: {
    backgroundColor: tokens.colors.background,
    borderRadius: tokens.radius.small,
    padding: tokens.spacing.medium,
  },
  addRow: { flexDirection: 'row', gap: tokens.spacing.small },
  actions: { flexDirection: 'row', gap: tokens.spacing.small },
  cancelButton: {
    alignItems: 'center',
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  confirmButton: { flex: 1 },
});
