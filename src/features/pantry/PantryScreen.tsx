import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { useAuth } from '@/src/features/auth/AuthProvider';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { PantryItemForm } from './PantryItemForm';
import type { PantryItem } from './pantry-repository';
import { isPendingPantryItem, usePantry } from './use-pantry';

function quantityLabel(item: PantryItem) {
  if (item.quantity == null) return 'Quantity not set';
  return `${item.quantity}${item.unit ? ` ${item.unit}` : ''}`;
}

export function PantryScreen() {
  const { user } = useAuth();
  const { create, error, items, loading, remove, saving, update } = usePantry();
  const [editing, setEditing] = useState<PantryItem | null>(null);
  const initialValue = useMemo(() => editing ? {
    name: editing.name,
    quantity: editing.quantity,
    unit: editing.unit,
  } : undefined, [editing?.id, editing?.name, editing?.quantity, editing?.unit]);

  return (
    <Screen>
      <AppText accessibilityRole="header" variant="title">Pantry</AppText>
      <AppText color="muted">Keep ingredients synced and ready for your next recipe.</AppText>
      <PantryItemForm
        draftName={`pantry:${editing?.id ?? 'new'}`}
        initialValue={initialValue}
        key={editing?.id ?? 'new'}
        onCancel={editing ? () => setEditing(null) : undefined}
        onSubmit={async (input) => {
          if (editing) {
            await update(editing.id, input);
            setEditing(null);
          } else {
            await create(input);
          }
        }}
        ownerId={user?.id}
        saving={saving}
      />
      <AppText variant="label">Your ingredients</AppText>
      {loading ? <AppText color="muted">Loading pantry…</AppText> : null}
      {error ? <AppText accessibilityRole="alert">Could not sync your pantry.</AppText> : null}
      {!loading && items.length === 0 ? <AppText color="muted">Your pantry is empty.</AppText> : null}
      {items.map((item) => (
        <View key={item.id} style={styles.item}>
          <View style={styles.itemText}>
            <AppText variant="label">{item.user_label || item.name}</AppText>
            <AppText color="muted">{quantityLabel(item)}</AppText>
          </View>
          {isPendingPantryItem(item) ? (
            <AppText color="muted">Saving…</AppText>
          ) : (
            <>
              <Pressable
                accessibilityLabel={`Edit ${item.name}`}
                accessibilityRole="button"
                onPress={() => setEditing(item)}
                style={styles.smallAction}
              >
                <AppText variant="label">Edit</AppText>
              </Pressable>
              <Pressable
                accessibilityLabel={`Remove ${item.name}`}
                accessibilityRole="button"
                onPress={() => { void remove(item.id).catch(() => undefined); }}
                style={styles.smallAction}
              >
                <AppText variant="label">Remove</AppText>
              </Pressable>
            </>
          )}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: {
    alignItems: 'center',
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    flexDirection: 'row',
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  itemText: { flex: 1 },
  smallAction: {
    alignItems: 'center',
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: tokens.spacing.small,
  },
});
