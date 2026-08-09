import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { AppText } from '@/src/ui/Text';
import {
  PhotoConfirmationScreen,
  type PhotoCandidate,
} from './PhotoConfirmationScreen';
import { uploadAndRecognizePhoto } from './photo-api';

const MAX_IMAGE_WIDTH = 1_600;

export interface PhotoInputProps {
  onConfirmed: (items: IngredientInput[]) => void;
}

export function PhotoInput({ onConfirmed }: PhotoInputProps) {
  const [candidates, setCandidates] = useState<PhotoCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function takePhoto() {
    setError(null);
    setWorking(true);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError('Camera access is off. You can still type ingredients above.');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        exif: false,
        mediaTypes: ['images'],
        quality: 1,
      });
      if (result.canceled) return;

      const asset = result.assets[0];
      if (!asset?.uri || !Number.isFinite(asset.width) || asset.width <= 0) {
        setError('We could not read that photo. You can still type ingredients above.');
        return;
      }

      const prepared = await manipulateAsync(
        asset.uri,
        [{ resize: { width: Math.min(asset.width, MAX_IMAGE_WIDTH) } }],
        { compress: 0.72, format: SaveFormat.JPEG },
      );
      const recognition = await uploadAndRecognizePhoto({
        mimeType: 'image/jpeg',
        uri: prepared.uri,
      });
      setCandidates(recognition.candidates);
    } catch {
      setError('Photo recognition is unavailable right now. You can still type ingredients above.');
    } finally {
      setWorking(false);
    }
  }

  if (candidates) {
    return (
      <PhotoConfirmationScreen
        candidates={candidates}
        onCancel={() => setCandidates(null)}
        onConfirm={(items) => {
          onConfirmed(items);
          setCandidates(null);
        }}
      />
    );
  }

  return (
    <View style={styles.section}>
      <AppButton
        accessibilityLabel="Take a photo"
        loading={working}
        onPress={() => void takePhoto()}
      >
        Take a photo
      </AppButton>
      <AppText color="muted">
        Camera access is requested after you tap. Your photo is uploaded privately for recognition
        as a temporary scan.
      </AppText>
      {error ? (
        <View accessibilityRole="alert">
          <AppText>{error}</AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: tokens.spacing.small,
  },
});
