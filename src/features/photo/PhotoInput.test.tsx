import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PhotoConfirmationScreen } from './PhotoConfirmationScreen';
import { PhotoInput as NativePhotoInput } from './PhotoInput.native';
import { PhotoInput as WebPhotoInput } from './PhotoInput.web';
import { uploadAndRecognizePhoto } from './photo-api';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const native = vi.hoisted(() => ({
  setAccessibilityFocus: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
  manipulateAsync: vi.fn(),
  requestCameraPermissionsAsync: vi.fn(),
  requestMediaLibraryPermissionsAsync: vi.fn(),
  uploadAndRecognizePhoto: vi.fn(),
}));

vi.mock('expo-image-picker', () => ({
  launchCameraAsync: native.launchCameraAsync,
  launchImageLibraryAsync: native.launchImageLibraryAsync,
  MediaTypeOptions: { Images: 'Images' },
  requestCameraPermissionsAsync: native.requestCameraPermissionsAsync,
  requestMediaLibraryPermissionsAsync: native.requestMediaLibraryPermissionsAsync,
}));

vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: native.manipulateAsync,
  SaveFormat: { JPEG: 'jpeg' },
}));

vi.mock('./photo-api', () => ({
  uploadAndRecognizePhoto: native.uploadAndRecognizePhoto,
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    AccessibilityInfo: { setAccessibilityFocus: native.setAccessibilityFocus },
    findNodeHandle: vi.fn(() => 42),
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

describe('PhotoConfirmationScreen', () => {
  it('does not emit recognized items until the user explicitly confirms them', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <PhotoConfirmationScreen
        candidates={[{ name: 'tomato', confidence: 0.82 }]}
        onConfirm={onConfirm}
      />,
    );

    expect(onConfirm).not.toHaveBeenCalled();

    await user.press(screen.getByLabelText('Use 1 ingredient'));

    expect(onConfirm).toHaveBeenCalledWith([{ name: 'tomato' }]);
  });

  it('confirms only the renamed, removed, and manually added ingredients', () => {
    const onConfirm = vi.fn();
    render(
      <PhotoConfirmationScreen
        candidates={[
          { name: 'tomato', confidence: 0.82 },
          { name: 'pepper', confidence: 0.42 },
        ]}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.changeText(screen.getByLabelText('Ingredient 1 name'), 'Cherry tomato');
    fireEvent.press(screen.getByLabelText('Remove pepper'));
    fireEvent.changeText(screen.getByLabelText('Add another ingredient'), 'Basil');
    fireEvent.press(screen.getByLabelText('Add Basil to recognized ingredients'));
    fireEvent.press(screen.getByLabelText('Use 2 ingredients'));

    expect(onConfirm).toHaveBeenCalledWith([
      { name: 'Cherry tomato' },
      { name: 'Basil' },
    ]);
  });
});

describe('PhotoInput on web', () => {
  it('renders no photo feature', () => {
    const view = render(<WebPhotoInput onConfirmed={vi.fn()} />);

    expect(view.toJSON()).toBeNull();
  });
});

describe('PhotoInput on native', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    native.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
    native.requestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: true });
    native.launchCameraAsync.mockResolvedValue({
      canceled: false,
      assets: [{ height: 1_200, uri: 'file://captured.jpg', width: 2_400 }],
    });
    native.launchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: [{ height: 1_600, uri: 'file://library.jpg', width: 1_200 }],
    });
    native.manipulateAsync.mockResolvedValue({
      height: 800,
      uri: 'file://resized.jpg',
      width: 1_600,
    });
    native.uploadAndRecognizePhoto.mockResolvedValue({
      candidates: [{ confidence: 0.82, name: 'tomato' }],
      scanId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('explains permission timing, private upload, and the 24-hour retention limit', () => {
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    expect(screen.getByText(
      'Camera or photo library access is requested only after you choose an action. Photos are uploaded privately and retained for at most 24 hours for recognition.',
    )).toBeTruthy();
  });

  it('requests camera permission only after Take a photo is pressed', async () => {
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    expect(native.requestCameraPermissionsAsync).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Take a photo'));

    await waitFor(() => expect(native.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1));
  });

  it('selects an existing photo without requesting camera permission', async () => {
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Choose a photo'));

    await waitFor(() => expect(screen.getByLabelText('Ingredient 1 name')).toBeTruthy());
    expect(native.requestMediaLibraryPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(native.launchImageLibraryAsync).toHaveBeenCalledWith({
      allowsEditing: false,
      exif: false,
      mediaTypes: ['images'],
      quality: 1,
    });
    expect(native.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(native.launchCameraAsync).not.toHaveBeenCalled();
    expect(native.manipulateAsync).toHaveBeenCalledWith(
      'file://library.jpg',
      [{ resize: { width: 1_200 } }],
      { compress: 0.72, format: 'jpeg' },
    );
  });

  it('keeps attempt tracking live across Strict Mode effect replay', async () => {
    render(
      <StrictMode>
        <NativePhotoInput onConfirmed={vi.fn()} />
      </StrictMode>,
    );

    fireEvent.press(screen.getByLabelText('Take a photo'));

    expect(await screen.findByLabelText('Ingredient 1 name')).toBeTruthy();
  });

  it('resizes and compresses a captured photo but keeps candidates provisional until confirmation', async () => {
    const onConfirmed = vi.fn();
    render(<NativePhotoInput onConfirmed={onConfirmed} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));

    await waitFor(() => expect(screen.getByLabelText('Ingredient 1 name')).toBeTruthy());
    expect(native.manipulateAsync).toHaveBeenCalledWith(
      'file://captured.jpg',
      [{ resize: { width: 1_600 } }],
      { compress: 0.72, format: 'jpeg' },
    );
    expect(uploadAndRecognizePhoto).toHaveBeenCalledWith({
      mimeType: 'image/jpeg', uri: 'file://resized.jpg',
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(onConfirmed).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Use 1 ingredient'));

    expect(onConfirmed).toHaveBeenCalledWith([{ name: 'tomato' }]);
  });

  it('merges multiple photos by normalized name and keeps the highest confidence', async () => {
    const onConfirmed = vi.fn();
    native.uploadAndRecognizePhoto
      .mockResolvedValueOnce({
        candidates: [
          { confidence: 0.55, name: 'Tomato' },
          { confidence: 0.84, name: 'rice' },
        ],
        scanId: '11111111-1111-4111-8111-111111111111',
      })
      .mockResolvedValueOnce({
        candidates: [
          { confidence: 0.92, name: ' tomato ' },
          { confidence: 0.76, name: 'basil' },
        ],
        scanId: '22222222-2222-4222-8222-222222222222',
      });
    render(<NativePhotoInput onConfirmed={onConfirmed} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(screen.getByLabelText('Ingredient 2 name')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Add another photo from library'));

    await waitFor(() => expect(screen.getByLabelText('Ingredient 3 name')).toBeTruthy());
    expect(screen.getByLabelText('Ingredient 1 name').props.value).toBe('tomato');
    expect(screen.getByText('92% confidence')).toBeTruthy();
    expect(screen.getByLabelText('Ingredient 2 name').props.value).toBe('rice');
    expect(screen.getByLabelText('Ingredient 3 name').props.value).toBe('basil');
    expect(onConfirmed).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Use 3 ingredients'));
    expect(onConfirmed).toHaveBeenCalledWith([
      { name: 'tomato' },
      { name: 'rice' },
      { name: 'basil' },
    ]);
  });

  it('preserves renames, removals, and manual additions when another photo succeeds', async () => {
    native.uploadAndRecognizePhoto
      .mockResolvedValueOnce({
        candidates: [
          { confidence: 0.82, name: 'tomato' },
          { confidence: 0.7, name: 'pepper' },
        ],
        scanId: '11111111-1111-4111-8111-111111111111',
      })
      .mockResolvedValueOnce({
        candidates: [{ confidence: 0.76, name: 'basil' }],
        scanId: '22222222-2222-4222-8222-222222222222',
      });
    const onConfirmed = vi.fn();
    render(<NativePhotoInput onConfirmed={onConfirmed} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(screen.getByLabelText('Ingredient 2 name')).toBeTruthy());
    fireEvent.changeText(screen.getByLabelText('Ingredient 1 name'), 'Cherry tomato');
    fireEvent.press(screen.getByLabelText('Remove pepper'));
    fireEvent.changeText(screen.getByLabelText('Add another ingredient'), 'Parsley');
    fireEvent.press(screen.getByLabelText('Add Parsley to recognized ingredients'));
    fireEvent.press(screen.getByLabelText('Add another photo from library'));

    await waitFor(() => expect(screen.getByLabelText('Ingredient 3 name')).toBeTruthy());
    expect(screen.getByLabelText('Ingredient 1 name').props.value).toBe('Cherry tomato');
    expect(screen.getByLabelText('Ingredient 2 name').props.value).toBe('Parsley');
    expect(screen.getByLabelText('Ingredient 3 name').props.value).toBe('basil');
    expect(screen.queryByDisplayValue('pepper')).toBeNull();

    fireEvent.press(screen.getByLabelText('Use 3 ingredients'));
    expect(onConfirmed).toHaveBeenCalledWith([
      { name: 'Cherry tomato' },
      { name: 'Parsley' },
      { name: 'basil' },
    ]);
  });

  it('announces an additional scan and prevents its late result from reopening a confirmed review', async () => {
    const second = deferred<{
      candidates: { confidence: number; name: string }[];
      scanId: string;
    }>();
    native.uploadAndRecognizePhoto
      .mockResolvedValueOnce({
        candidates: [{ confidence: 0.82, name: 'tomato' }],
        scanId: '11111111-1111-4111-8111-111111111111',
      })
      .mockReturnValueOnce(second.promise);
    const onConfirmed = vi.fn();
    render(<NativePhotoInput onConfirmed={onConfirmed} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(screen.getByLabelText('Ingredient 1 name')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Add another photo from library'));
    await waitFor(() => expect(native.uploadAndRecognizePhoto).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Recognizing added photo…')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Use 1 ingredient'));

    expect(onConfirmed).toHaveBeenCalledWith([{ name: 'tomato' }]);
    await act(async () => second.resolve({
      candidates: [{ confidence: 0.9, name: 'late basil' }],
      scanId: '22222222-2222-4222-8222-222222222222',
    }));
    expect(screen.queryByLabelText('Review recognized ingredients')).toBeNull();
  });

  it('prevents an additional scan result from reopening a cancelled review', async () => {
    const second = deferred<{
      candidates: { confidence: number; name: string }[];
      scanId: string;
    }>();
    native.uploadAndRecognizePhoto
      .mockResolvedValueOnce({
        candidates: [{ confidence: 0.82, name: 'tomato' }],
        scanId: '11111111-1111-4111-8111-111111111111',
      })
      .mockReturnValueOnce(second.promise);
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(screen.getByLabelText('Ingredient 1 name')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Add another photo from library'));
    await waitFor(() => expect(native.uploadAndRecognizePhoto).toHaveBeenCalledTimes(2));
    fireEvent.press(screen.getByLabelText('Cancel photo results'));

    await act(async () => second.resolve({
      candidates: [{ confidence: 0.9, name: 'late basil' }],
      scanId: '22222222-2222-4222-8222-222222222222',
    }));
    expect(screen.queryByLabelText('Review recognized ingredients')).toBeNull();
  });

  it('keeps earlier candidates visible when an additional photo fails', async () => {
    native.uploadAndRecognizePhoto
      .mockResolvedValueOnce({
        candidates: [{ confidence: 0.82, name: 'tomato' }],
        scanId: '11111111-1111-4111-8111-111111111111',
      })
      .mockRejectedValueOnce(new Error('provider unavailable'));
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(screen.getByLabelText('Ingredient 1 name')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Add another photo from library'));

    expect(await screen.findByText(
      'Photo recognition is unavailable right now. Your earlier results are still here.',
    )).toBeTruthy();
    expect(screen.getByLabelText('Ingredient 1 name').props.value).toBe('tomato');
  });

  it('offers another scan and manual correction when a photo finds no ingredients', async () => {
    native.uploadAndRecognizePhoto.mockResolvedValueOnce({
      candidates: [],
      scanId: '11111111-1111-4111-8111-111111111111',
    });
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));

    expect(await screen.findByText(
      'No ingredients recognized yet. Try another angle or add an ingredient below.',
    )).toBeTruthy();
    expect(screen.getByLabelText('Add another photo with camera')).toBeTruthy();
    expect(screen.getByLabelText('Add another photo from library')).toBeTruthy();
    expect(screen.getByLabelText('Add another ingredient')).toBeTruthy();
  });

  it('shows a manual-entry path without opening the camera when permission is denied', async () => {
    native.requestCameraPermissionsAsync.mockResolvedValueOnce({ granted: false });
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));

    expect(await screen.findByText(
      'Camera access is off. You can still type ingredients above.',
    )).toBeTruthy();
    expect(native.launchCameraAsync).not.toHaveBeenCalled();
    await waitFor(() => expect(native.setAccessibilityFocus).toHaveBeenCalledWith(42));
  });

  it('bounds a stalled permission request and ignores its late result', async () => {
    const permission = deferred<{ granted: boolean }>();
    native.requestCameraPermissionsAsync.mockReturnValueOnce(permission.promise);
    render(<NativePhotoInput onConfirmed={vi.fn()} stageTimeoutMs={5} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(native.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(
      'Photo recognition is unavailable right now. You can still type ingredients above.',
    )).toBeTruthy();
    expect(screen.queryByLabelText('Cancel photo attempt')).toBeNull();

    await act(async () => permission.resolve({ granted: true }));
    expect(native.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('bounds a stalled camera capture and ignores its late result', async () => {
    const capture = deferred<{
      assets: { height: number; uri: string; width: number }[];
      canceled: false;
    }>();
    native.launchCameraAsync.mockReturnValueOnce(capture.promise);
    render(<NativePhotoInput onConfirmed={vi.fn()} stageTimeoutMs={5} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(native.launchCameraAsync).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(
      'Photo recognition is unavailable right now. You can still type ingredients above.',
    )).toBeTruthy();
    expect(screen.queryByLabelText('Cancel photo attempt')).toBeNull();

    await act(async () => capture.resolve({
      assets: [{ height: 1_200, uri: 'file://late.jpg', width: 2_400 }],
      canceled: false,
    }));
    expect(native.manipulateAsync).not.toHaveBeenCalled();
  });

  it('bounds stalled image manipulation and never uploads its late output', async () => {
    const manipulation = deferred<{ height: number; uri: string; width: number }>();
    native.manipulateAsync.mockReturnValueOnce(manipulation.promise);
    render(<NativePhotoInput onConfirmed={vi.fn()} stageTimeoutMs={5} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(native.manipulateAsync).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(
      'Photo recognition is unavailable right now. You can still type ingredients above.',
    )).toBeTruthy();
    expect(screen.queryByLabelText('Cancel photo attempt')).toBeNull();

    await act(async () => manipulation.resolve({
      height: 800,
      uri: 'file://late-resized.jpg',
      width: 1_600,
    }));
    expect(native.uploadAndRecognizePhoto).not.toHaveBeenCalled();
  });

  it('cancels a stalled native capture promptly and ignores its late result', async () => {
    const capture = deferred<{
      assets: { height: number; uri: string; width: number }[];
      canceled: false;
    }>();
    native.launchCameraAsync.mockReturnValueOnce(capture.promise);
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(native.launchCameraAsync).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByLabelText('Cancel photo attempt'));

    expect(screen.queryByLabelText('Cancel photo attempt')).toBeNull();
    expect(screen.getByLabelText('Take a photo')).toBeTruthy();
    await waitFor(() => expect(native.setAccessibilityFocus).toHaveBeenCalledWith(42));
    await act(async () => capture.resolve({
      assets: [{ height: 1_200, uri: 'file://late.jpg', width: 2_400 }],
      canceled: false,
    }));
    expect(native.manipulateAsync).not.toHaveBeenCalled();
  });

  it('aborts the attempt on unmount and ignores its late result', async () => {
    const recognition = deferred<{
      candidates: { confidence: number; name: string }[];
      scanId: string;
    }>();
    let attemptSignal: AbortSignal | undefined;
    native.uploadAndRecognizePhoto.mockImplementationOnce((_photo, options) => {
      attemptSignal = options.signal;
      return recognition.promise;
    });
    const onConfirmed = vi.fn();
    const view = render(<NativePhotoInput onConfirmed={onConfirmed} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(native.uploadAndRecognizePhoto).toHaveBeenCalledTimes(1));
    expect(attemptSignal?.aborted).toBe(false);

    view.unmount();
    expect(attemptSignal?.aborted).toBe(true);
    await act(async () => recognition.resolve({
      candidates: [{ confidence: 0.9, name: 'stale tomato' }],
      scanId: '11111111-1111-4111-8111-111111111111',
    }));
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it('cancels and invalidates a stale attempt before a later attempt completes', async () => {
    const first = deferred<{
      candidates: { confidence: number; name: string }[];
      scanId: string;
    }>();
    let firstSignal: AbortSignal | undefined;
    native.uploadAndRecognizePhoto
      .mockImplementationOnce((_photo, options) => {
        firstSignal = options.signal;
        return first.promise;
      })
      .mockResolvedValueOnce({
        candidates: [{ confidence: 0.88, name: 'Basil' }],
        scanId: '22222222-2222-4222-8222-222222222222',
      });
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(native.uploadAndRecognizePhoto).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByLabelText('Cancel photo attempt'));

    expect(firstSignal?.aborted).toBe(true);
    fireEvent.press(screen.getByLabelText('Take a photo'));
    await waitFor(() => expect(screen.getByLabelText('Ingredient 1 name').props.value).toBe('Basil'));

    await act(async () => first.resolve({
      candidates: [{ confidence: 0.99, name: 'Stale tomato' }],
      scanId: '11111111-1111-4111-8111-111111111111',
    }));
    expect(screen.getByLabelText('Ingredient 1 name').props.value).toBe('Basil');
  });
});
