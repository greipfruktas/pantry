import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { AppText } from '@/src/ui/Text';
import {
  PhotoConfirmationScreen,
  type PhotoCandidate,
} from './PhotoConfirmationScreen';
import { photoStageTimeout, runPhotoAttemptStage } from './photo-attempt';
import { uploadAndRecognizePhoto } from './photo-api';

const MAX_IMAGE_WIDTH = 1_600;

export interface PhotoInputProps {
  onConfirmed: (items: IngredientInput[]) => void;
  stageTimeoutMs?: number;
}

interface PhotoAttempt {
  controller: AbortController;
  id: number;
}

export function PhotoInput({ onConfirmed, stageTimeoutMs }: PhotoInputProps) {
  const [candidates, setCandidates] = useState<PhotoCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const activeAttempt = useRef<PhotoAttempt | null>(null);
  const takePhotoButton = useRef<View>(null);
  const mounted = useRef(true);
  const nextAttemptId = useRef(0);
  const timeoutMs = photoStageTimeout(stageTimeoutMs);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeAttempt.current?.controller.abort();
      activeAttempt.current = null;
    };
  }, []);

  function isCurrent(attempt: PhotoAttempt): boolean {
    return mounted.current &&
      !attempt.controller.signal.aborted &&
      activeAttempt.current?.id === attempt.id;
  }

  function restoreTakePhotoFocus() {
    setTimeout(() => {
      const handle = findNodeHandle(takePhotoButton.current);
      if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle);
    }, 0);
  }

  function cancelPhotoAttempt() {
    const attempt = activeAttempt.current;
    if (!attempt) return;
    attempt.controller.abort();
    activeAttempt.current = null;
    setError(null);
    setWorking(false);
    restoreTakePhotoFocus();
  }

  async function takePhoto() {
    activeAttempt.current?.controller.abort();
    const attempt: PhotoAttempt = {
      controller: new AbortController(),
      id: nextAttemptId.current + 1,
    };
    nextAttemptId.current = attempt.id;
    activeAttempt.current = attempt;
    setError(null);
    setWorking(true);
    try {
      const permission = await runPhotoAttemptStage(
        () => ImagePicker.requestCameraPermissionsAsync(),
        attempt.controller.signal,
        timeoutMs,
      );
      if (!isCurrent(attempt)) return;
      if (!permission.granted) {
        setError('Camera access is off. You can still type ingredients above.');
        restoreTakePhotoFocus();
        return;
      }

      const result = await runPhotoAttemptStage(
        () => ImagePicker.launchCameraAsync({
          allowsEditing: false,
          exif: false,
          mediaTypes: ['images'],
          quality: 1,
        }),
        attempt.controller.signal,
        timeoutMs,
      );
      if (!isCurrent(attempt)) return;
      if (result.canceled) {
        restoreTakePhotoFocus();
        return;
      }

      const asset = result.assets[0];
      if (!asset?.uri || !Number.isFinite(asset.width) || asset.width <= 0) {
        setError('We could not read that photo. You can still type ingredients above.');
        return;
      }

      const prepared = await runPhotoAttemptStage(
        () => manipulateAsync(
          asset.uri,
          [{ resize: { width: Math.min(asset.width, MAX_IMAGE_WIDTH) } }],
          { compress: 0.72, format: SaveFormat.JPEG },
        ),
        attempt.controller.signal,
        timeoutMs,
      );
      if (!isCurrent(attempt)) return;
      const recognition = await uploadAndRecognizePhoto({
        mimeType: 'image/jpeg',
        uri: prepared.uri,
      }, {
        signal: attempt.controller.signal,
      });
      if (!isCurrent(attempt)) return;
      setCandidates(recognition.candidates);
    } catch {
      if (isCurrent(attempt)) {
        setError('Photo recognition is unavailable right now. You can still type ingredients above.');
        restoreTakePhotoFocus();
      }
    } finally {
      if (activeAttempt.current?.id === attempt.id) {
        activeAttempt.current = null;
        if (mounted.current) setWorking(false);
      }
    }
  }

  if (candidates) {
    return (
      <PhotoConfirmationScreen
        candidates={candidates}
        onCancel={() => {
          setCandidates(null);
          restoreTakePhotoFocus();
        }}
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
        ref={takePhotoButton}
      >
        Take a photo
      </AppButton>
      {working ? (
        <AppButton accessibilityLabel="Cancel photo attempt" onPress={cancelPhotoAttempt}>
          Cancel photo
        </AppButton>
      ) : null}
      <AppText color="muted">
        Camera access is requested after you tap. Your photo is uploaded privately and retained for
        at most 24 hours for recognition.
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
