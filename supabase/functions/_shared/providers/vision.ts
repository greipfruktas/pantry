export type VisionImageMimeType = 'image/jpeg' | 'image/png';

export interface VisionProviderRequest {
  bytes: Uint8Array;
  mimeType: VisionImageMimeType;
  signal?: AbortSignal;
}

export interface VisionProvider {
  recognize(request: VisionProviderRequest): Promise<unknown>;
}

export type VisionProviderErrorCode = 'INVALID_OUTPUT' | 'RATE_LIMITED' | 'UNAVAILABLE';

export class VisionProviderError extends Error {
  constructor(readonly code: VisionProviderErrorCode) {
    super(code);
    this.name = 'VisionProviderError';
  }
}
