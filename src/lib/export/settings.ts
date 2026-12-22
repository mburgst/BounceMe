import { ExportRangeError } from '../engine-errors';

export const TEXT_PREVIEW_LIMIT = 8192;
export const BINARY_PREVIEW_BYTES = 256;

/** Export settings are independent of waveform generation and never change samples. */
export type ExportFormat =
  'kick' | 'csv' | 'turbo' | 'acme' | 'dasm' | 'masm' | 'c' | 'java' | 'javascript' | 'binary';
type NumberBase = 'decimal' | 'hex';
export type ElementType = 'auto' | 'uint8' | 'int8' | 'uint16' | 'int16' | 'int32';
export type ActualElementType = Exclude<ElementType, 'auto'>;

export interface ExportSettings {
  format: ExportFormat;
  numberBase: NumberBase;
  elementType: ElementType;
}

export interface ExportResult {
  /** Source text, or a bounded hexadecimal preview for binary data. */
  text: string;
  /** UTF-8 without BOM for text; actual little-endian data for binary. */
  bytes: Uint8Array;
  /** Includes the leading dot. */
  fileExtension: string;
  mimeType: string;
  actualElementType: ActualElementType;
  isBinary: boolean;
}

export const exportFormats: ReadonlyArray<{ id: ExportFormat; label: string }> = [
  { id: 'kick', label: 'Kick Assembler list' },
  { id: 'csv', label: 'CSV' },
  { id: 'turbo', label: 'Turbo Assembler' },
  { id: 'acme', label: 'ACME' },
  { id: 'dasm', label: 'DASM' },
  { id: 'masm', label: 'TASM / MASM' },
  { id: 'c', label: 'C / C++' },
  { id: 'java', label: 'Java' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'binary', label: 'Binary data' },
];

export const elementTypes: ReadonlyArray<{ id: ElementType; label: string }> = [
  { id: 'auto', label: 'Automatic' },
  { id: 'uint8', label: 'UInt8 · 0 to 255' },
  { id: 'int8', label: 'Int8 · −128 to 127' },
  { id: 'uint16', label: 'UInt16 · 0 to 65,535' },
  { id: 'int16', label: 'Int16 · −32,768 to 32,767' },
  { id: 'int32', label: 'Int32' },
];

export function defaultExportSettings(): ExportSettings {
  return { format: 'kick', numberBase: 'decimal', elementType: 'auto' };
}

export type Width = 1 | 2 | 4;
export interface TypeInfo {
  minimum: number;
  maximum: number;
  width: Width;
  name: string;
  cName: string;
}

export const INT32_MIN = -2_147_483_648;
export const INT32_MAX = 2_147_483_647;
export const typeInfo: Record<ActualElementType, TypeInfo> = {
  uint8: { minimum: 0, maximum: 255, width: 1, name: 'UInt8', cName: 'uint8_t' },
  int8: { minimum: -128, maximum: 127, width: 1, name: 'Int8', cName: 'int8_t' },
  uint16: { minimum: 0, maximum: 65_535, width: 2, name: 'UInt16', cName: 'uint16_t' },
  int16: { minimum: -32_768, maximum: 32_767, width: 2, name: 'Int16', cName: 'int16_t' },
  int32: { minimum: INT32_MIN, maximum: INT32_MAX, width: 4, name: 'Int32', cName: 'int32_t' },
};
const formatIds = new Set<string>(exportFormats.map(option => option.id));
const elementTypeIds = new Set<string>(elementTypes.map(option => option.id));

interface ValueRange {
  min: number;
  max: number;
}

function validateCount(values: ArrayLike<number>) {
  if (values == null || (typeof values !== 'object' && typeof values !== 'function')) {
    throw new TypeError('Export values must be an array-like object containing Int32 integers.');
  }
  if (!Number.isInteger(values.length) || values.length < 0 || values.length > INT32_MAX) {
    throw new RangeError('The value count must be a nonnegative Int32 integer.');
  }
  if (values.length === 0) throw new RangeError('There are no values to export.');
}

/** Validate every value before any bitwise conversion can truncate it. */
export function valueRange(values: ArrayLike<number>): ValueRange {
  validateCount(values);
  let minimum = INT32_MAX;
  let maximum = INT32_MIN;
  // The generator already stores signed 32-bit integers. Other inputs,
  // including floating point typed arrays, still need per-element validation.
  if (values instanceof Int32Array && ArrayBuffer.isView(values)) {
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (value < minimum) minimum = value;
      if (value > maximum) maximum = value;
    }
    return { min: minimum, max: maximum };
  }
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new TypeError(`The value ${String(value)} at index ${index} must be a finite integer.`);
    }
    if (value < INT32_MIN || value > INT32_MAX) {
      throw new RangeError(
        `The value ${value} at index ${index} is outside the Int32 range (${INT32_MIN} to ${INT32_MAX}).`,
      );
    }
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  return { min: minimum, max: maximum };
}

/** Auto examines the entire range. Explicit types also validate their range. */
export function resolveElementType(values: ArrayLike<number>, requested: ElementType = 'auto'): ActualElementType {
  if (!elementTypeIds.has(requested)) throw new TypeError('Unknown export element type.');
  return typeForRange(values, requested, valueRange(values));
}

function typeForRange(
  values: ArrayLike<number>,
  requested: ElementType,
  { min: minimum, max: maximum }: ValueRange,
): ActualElementType {
  if (requested === 'auto') {
    if (minimum >= 0) return maximum <= 255 ? 'uint8' : maximum <= 65_535 ? 'uint16' : 'int32';
    if (minimum >= -128 && maximum <= 127) return 'int8';
    if (minimum >= -32_768 && maximum <= 32_767) return 'int16';
    return 'int32';
  }

  const info = typeInfo[requested];
  if (minimum < info.minimum || maximum > info.maximum) {
    for (let index = 0; index < values.length; index++) {
      const value = values[index]!;
      if (value < info.minimum || value > info.maximum) {
        throw new ExportRangeError(
          `The value ${value} at index ${index} is outside the ${info.name} range ` +
            `(${info.minimum} to ${info.maximum}). Select Automatic or a suitable type ` +
            'that supports signed values or a wider range.',
        );
      }
    }
  }
  return requested;
}

export function validateExport(values: ArrayLike<number>, settings: ExportSettings, knownRange?: ValueRange) {
  if (
    settings == null ||
    typeof settings !== 'object' ||
    !formatIds.has(settings.format) ||
    (settings.numberBase !== 'decimal' && settings.numberBase !== 'hex') ||
    !elementTypeIds.has(settings.elementType)
  ) {
    throw new TypeError('Unknown export format, number base or element type.');
  }
  const range = knownRange ?? valueRange(values);
  const actualElementType = typeForRange(values, settings.elementType, range);
  const width = typeInfo[actualElementType].width;
  if (settings.format === 'turbo' && width !== 1) {
    throw new ExportRangeError(
      'Turbo Assembler export supports only 8-bit elements. Select UInt8/Int8 for values in range ' +
        'or use another export format.',
    );
  }
  return { actualElementType, range };
}

const extensions: Record<Exclude<ExportFormat, 'binary'>, string> = {
  kick: '.asm',
  turbo: '.asm',
  acme: '.asm',
  dasm: '.asm',
  masm: '.asm',
  csv: '.csv',
  c: '.c',
  java: '.java',
  javascript: '.js',
};

export function exportMetadata(format: ExportFormat) {
  if (format === 'binary') return { fileExtension: '.bin', mimeType: 'application/octet-stream', isBinary: true };
  const mimeType =
    format === 'csv'
      ? 'text/csv;charset=utf-8'
      : format === 'javascript'
        ? 'text/javascript;charset=utf-8'
        : 'text/plain;charset=utf-8';
  return { fileExtension: extensions[format], mimeType, isBinary: false };
}
