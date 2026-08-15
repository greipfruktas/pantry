import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { clearDraft, loadDraft, saveDraft, scheduleDraftSave } from '@/src/lib/persisted-drafts';
import { useDraftUnmountFlush } from '@/src/lib/use-draft-unmount-flush';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { AppText } from '@/src/ui/Text';
import type { PantryItemInput } from './pantry-repository';

export interface PantryItemFormProps {
  draftName?: string;
  initialValue?: PantryItemInput;
  onCancel?: () => void;
  onSubmit: (input: PantryItemInput) => Promise<unknown> | unknown;
  ownerId?: string;
  saving?: boolean;
}

interface PantryFormDraft {
  name: string;
  quantity: string;
  unit: string;
}

function isPantryFormDraft(value: unknown): value is PantryFormDraft {
  if (typeof value !== 'object' || value === null) return false;
  const draft = value as Partial<PantryFormDraft>;
  return typeof draft.name === 'string'
    && typeof draft.quantity === 'string'
    && typeof draft.unit === 'string';
}

export function PantryItemForm({
  draftName,
  initialValue,
  onCancel,
  onSubmit,
  ownerId,
  saving = false,
}: PantryItemFormProps) {
  const [name, setName] = useState(initialValue?.name ?? '');
  const [quantity, setQuantity] = useState(initialValue?.quantity?.toString() ?? '');
  const [unit, setUnit] = useState(initialValue?.unit ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [draftReady, setDraftReady] = useState(!draftName || !ownerId);
  const draftRevision = useRef(0);
  const latestDraft = useRef<PantryFormDraft>({
    name: initialValue?.name ?? '',
    quantity: initialValue?.quantity?.toString() ?? '',
    unit: initialValue?.unit ?? '',
  });
  useDraftUnmountFlush(draftName, ownerId, draftRevision, latestDraft);

  useEffect(() => {
    const nextDraft = {
      name: initialValue?.name ?? '',
      quantity: initialValue?.quantity?.toString() ?? '',
      unit: initialValue?.unit ?? '',
    };
    latestDraft.current = nextDraft;
    setName(nextDraft.name);
    setQuantity(nextDraft.quantity);
    setUnit(nextDraft.unit);
    setError(null);
    setSubmitError(null);
    draftRevision.current = 0;
  }, [initialValue]);

  useEffect(() => {
    let active = true;
    if (!draftName || !ownerId) {
      setDraftReady(true);
      return () => { active = false; };
    }
    setDraftReady(false);
    draftRevision.current = 0;
    void loadDraft<unknown>(draftName, ownerId).then((stored) => {
      if (!active || draftRevision.current !== 0 || !isPantryFormDraft(stored)) return;
      latestDraft.current = stored;
      setName(stored.name);
      setQuantity(stored.quantity);
      setUnit(stored.unit);
    }).catch(() => undefined).finally(() => {
      if (active) setDraftReady(true);
    });
    return () => { active = false; };
  }, [draftName, ownerId]);

  useEffect(() => {
    if (!draftReady || !draftName || !ownerId || draftRevision.current === 0) return;
    const timeout = scheduleDraftSave(draftRevision, () => {
      void saveDraft(draftName, { name, quantity, unit }, ownerId).catch(() => undefined);
    });
    return () => clearTimeout(timeout);
  }, [draftName, draftReady, name, ownerId, quantity, unit]);

  async function submit() {
    if (!draftReady) return;
    const submittedRevision = draftRevision.current;
    const trimmedName = name.trim();
    const parsedQuantity = quantity.trim() ? Number(quantity) : null;
    if (!trimmedName) {
      setError('Ingredient name is required.');
      return;
    }
    if (parsedQuantity != null && (!Number.isFinite(parsedQuantity) || parsedQuantity < 0)) {
      setError('Enter a quantity of zero or greater.');
      return;
    }
    setError(null);
    setSubmitError(null);
    try {
      await onSubmit({ name: trimmedName, quantity: parsedQuantity, unit: unit.trim() || null });
      if (draftRevision.current === submittedRevision) {
        draftRevision.current = 0;
        if (draftName && ownerId) await clearDraft(draftName, ownerId).catch(() => undefined);
        if (!initialValue) {
          latestDraft.current = { name: '', quantity: '', unit: '' };
          setName('');
          setQuantity('');
          setUnit('');
        }
      } else if (draftName && ownerId) {
        await saveDraft(draftName, latestDraft.current, ownerId).catch(() => undefined);
      }
    } catch (saveError) {
      setSubmitError(saveError);
    }
  }

  async function cancel() {
    if (!draftReady) return;
    draftRevision.current = 0;
    if (draftName && ownerId) await clearDraft(draftName, ownerId).catch(() => undefined);
    onCancel?.();
  }

  return (
    <View style={styles.card}>
      <AppText variant="label">{initialValue ? 'Edit pantry item' : 'Add pantry item'}</AppText>
      <TextInput
        accessibilityLabel="Ingredient name"
        autoCapitalize="sentences"
        onChangeText={(value) => {
          draftRevision.current += 1;
          latestDraft.current = { ...latestDraft.current, name: value };
          setName(value);
        }}
        placeholder="e.g. chickpeas"
        style={styles.input}
        value={name}
      />
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Quantity"
          keyboardType="decimal-pad"
          onChangeText={(value) => {
            draftRevision.current += 1;
            latestDraft.current = { ...latestDraft.current, quantity: value };
            setQuantity(value);
          }}
          placeholder="Quantity"
          style={[styles.input, styles.flex]}
          value={quantity}
        />
        <TextInput
          accessibilityLabel="Unit"
          onChangeText={(value) => {
            draftRevision.current += 1;
            latestDraft.current = { ...latestDraft.current, unit: value };
            setUnit(value);
          }}
          placeholder="Unit"
          style={[styles.input, styles.flex]}
          value={unit}
        />
      </View>
      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
      {submitError ? <ErrorState error={submitError} onRetry={() => void submit()} retrying={saving} /> : null}
      <View style={styles.actions}>
        <AppButton
          accessibilityLabel={initialValue ? 'Save pantry item' : 'Add pantry item'}
          disabled={!draftReady}
          loading={saving}
          onPress={() => void submit()}
          style={styles.flex}
        >
          {initialValue ? 'Save' : 'Add'}
        </AppButton>
        {onCancel ? (
          <AppButton
            accessibilityLabel="Cancel editing"
            disabled={!draftReady}
            onPress={() => void cancel()}
            style={styles.secondary}
          >
            Cancel
          </AppButton>
        ) : null}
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
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  input: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  row: { flexDirection: 'row', gap: tokens.spacing.small },
  actions: { flexDirection: 'row', gap: tokens.spacing.small },
  flex: { flex: 1 },
  secondary: { backgroundColor: tokens.colors.textMuted, borderColor: tokens.colors.textMuted },
});
