import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PhotoConfirmationScreen } from './PhotoConfirmationScreen';
import { PhotoInput as NativePhotoInput } from './PhotoInput.native';
import { PhotoInput as WebPhotoInput } from './PhotoInput.web';
import { uploadAndRecognizePhoto } from './photo-api';

const native = vi.hoisted(() => ({
  launchCameraAsync: vi.fn(),
  manipulateAsync: vi.fn(),
  requestCameraPermissionsAsync: vi.fn(),
  uploadAndRecognizePhoto: vi.fn(),
}));

vi.mock('expo-image-picker', () => ({
  launchCameraAsync: native.launchCameraAsync,
  MediaTypeOptions: { Images: 'Images' },
  requestCameraPermissionsAsync: native.requestCameraPermissionsAsync,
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
    vi.clearAllMocks();
    native.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
    native.launchCameraAsync.mockResolvedValue({
      canceled: false,
      assets: [{ height: 1_200, uri: 'file://captured.jpg', width: 2_400 }],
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

  it('requests camera permission only after Take a photo is pressed', async () => {
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    expect(native.requestCameraPermissionsAsync).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Take a photo'));

    await waitFor(() => expect(native.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1));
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
      mimeType: 'image/jpeg',
      uri: 'file://resized.jpg',
    });
    expect(onConfirmed).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('Use 1 ingredient'));

    expect(onConfirmed).toHaveBeenCalledWith([{ name: 'tomato' }]);
  });

  it('shows a manual-entry path without opening the camera when permission is denied', async () => {
    native.requestCameraPermissionsAsync.mockResolvedValueOnce({ granted: false });
    render(<NativePhotoInput onConfirmed={vi.fn()} />);

    fireEvent.press(screen.getByLabelText('Take a photo'));

    expect(await screen.findByText(
      'Camera access is off. You can still type ingredients above.',
    )).toBeTruthy();
    expect(native.launchCameraAsync).not.toHaveBeenCalled();
  });
});
