// Browser-side instrumentation installed by Playwright, excluded from the application project.
interface WorkerSample {
  calculation: number;
  elementType: string;
  minimum: number;
  maximum: number;
  deferred: boolean;
  previewCount: number;
  fileBytes: number;
  arrays: number;
  transferred: number;
  longestMs?: number;
  validationMs?: number;
  totalValidationMs?: number;
  slices?: number;
  initialMs?: number;
  frameMs?: number;
}

interface Window {
  axe: typeof import('axe-core');
  samples: WorkerSample[];
  workerRequests: number;
  workerReleases: number;
  workerStarts: number;
  workerStops: number;
  workerCount: number;
  measureFrames?: boolean;
  holdPreview?: boolean;
  resumePreview?: () => void;
  editStart: number;
  hashNextMix?: boolean;
  mixToHash?: Int32Array<ArrayBuffer>;
  writes: number;
  fullRequests: number;
  copied: string | null;
  holdWrite: (path: 'item' | 'text') => void;
  settleWrite: () => void;
  largeDecodes: number;
  copySamples: { path: 'item' | 'text'; ms: number | null; sha256: string; bytes: number }[];
}
