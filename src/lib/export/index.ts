import { encodeSource, joinSource, textResult, type TextSource } from './text-encoding';

/** Export settings are independent of waveform generation and never change samples. */
export type ExportFormat =
  | 'kick' | 'csv' | 'turbo' | 'acme' | 'dasm' | 'masm'
  | 'c' | 'java' | 'javascript' | 'binary';
export type NumberBase = 'decimal' | 'hex';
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

type Width = 1 | 2 | 4;
interface TypeInfo {
  minimum: number;
  maximum: number;
  width: Width;
  name: string;
  cName: string;
}

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const VALUES_PER_LINE = 16;
export const BINARY_PREVIEW_BYTES = 256;
const JAVA_LITERAL_LIMIT = 4096;
const JAVA_VALUES_PER_CHUNK = 512;
const typeInfo: Record<ActualElementType, TypeInfo> = {
  uint8: { minimum: 0, maximum: 255, width: 1, name: 'UInt8', cName: 'uint8_t' },
  int8: { minimum: -128, maximum: 127, width: 1, name: 'Int8', cName: 'int8_t' },
  uint16: { minimum: 0, maximum: 65_535, width: 2, name: 'UInt16', cName: 'uint16_t' },
  int16: { minimum: -32_768, maximum: 32_767, width: 2, name: 'Int16', cName: 'int16_t' },
  int32: { minimum: INT32_MIN, maximum: INT32_MAX, width: 4, name: 'Int32', cName: 'int32_t' },
};
const extensions: Record<Exclude<ExportFormat, 'binary'>, string> = {
  kick: '.asm', turbo: '.asm', acme: '.asm', dasm: '.asm', masm: '.asm',
  csv: '.csv', c: '.c', java: '.java', javascript: '.js',
};
const formatIds = new Set<string>(exportFormats.map(option => option.id));
const elementTypeIds = new Set<string>(elementTypes.map(option => option.id));

interface ValueRange { min: number; max: number }

/** Validate every value before any bitwise conversion can truncate it. */
function valueRange(values: ArrayLike<number>): ValueRange {
  if (values == null || (typeof values !== 'object' && typeof values !== 'function')) {
    throw new TypeError('Export values must be an array-like object containing Int32 integers.');
  }
  if (!Number.isInteger(values.length) || values.length < 0 || values.length > INT32_MAX) {
    throw new RangeError('The value count must be a nonnegative Int32 integer.');
  }
  if (values.length === 0) throw new RangeError('There are no values to export.');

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
export function resolveElementType(
  values: ArrayLike<number>, requested: ElementType = 'auto',
): ActualElementType {
  if (!elementTypeIds.has(requested)) throw new TypeError('Unknown export element type.');
  return typeForRange(values, requested, valueRange(values));
}

function typeForRange(
  values: ArrayLike<number>, requested: ElementType, { min: minimum, max: maximum }: ValueRange,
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
        throw new RangeError(
          `The value ${value} at index ${index} is outside the ${info.name} range ` +
          `(${info.minimum} to ${info.maximum}). Select Automatic or a suitable type ` +
          'that supports signed values or a wider range.',
        );
      }
    }
  }
  return requested;
}

/** Memory directives encode the bits only after the mathematical range is valid. */
function bits(value: number, width: Width): number {
  const unsigned = value >>> 0;
  return width === 1 ? unsigned & 0xff : width === 2 ? unsigned & 0xffff : unsigned;
}

function hex(value: number, digits: number): string {
  return value.toString(16).toUpperCase().padStart(digits, '0');
}

function signedLiteral(value: number, hexadecimal: boolean, prefix: string, width: Width): string {
  if (!hexadecimal) return String(value);
  // All Int32 magnitudes, including 2147483648, are exact JavaScript numbers.
  return (value < 0 ? '-' : '') + prefix + hex(Math.abs(value), width * 2);
}

function cLiteral(value: number, hexadecimal: boolean, width: Width): string {
  if (value === INT32_MIN) return 'INT32_MIN';
  if (!hexadecimal) return String(value);
  const literal = signedLiteral(value, true, '0x', width);
  // A signed long is at least 32 bits, including on C targets with 16-bit int.
  return value < -32_767 ? literal + 'L' : literal;
}

function javaLiteral(value: number, hexadecimal: boolean, width: Width): string {
  return hexadecimal && value === INT32_MIN
    ? 'Integer.MIN_VALUE' : signedLiteral(value, hexadecimal, '0x', width);
}

type LiteralFormatter = (value: number) => string;
function chunk(values: ArrayLike<number>, start: number, format: LiteralFormatter, separator = ', '): string {
  const result: string[] = [];
  for (let index = start; index < Math.min(start + VALUES_PER_LINE, values.length); index++) {
    result.push(format(values[index]!));
  }
  return result.join(separator);
}

function csv(values: ArrayLike<number>, format: LiteralFormatter): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    chunks.push(chunk(values, start, format, ','));
  }
  return chunks;
}

function kickList(values: ArrayLike<number>, hexadecimal: boolean, width: Width): string[] {
  const lines = ['.var sineTable = List()'];
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    lines.push('.eval sineTable.add(' +
      chunk(values, start, value => signedLiteral(value, hexadecimal, '$', width)) + ')');
  }
  return lines;
}

function assemblyLines(
  values: ArrayLike<number>, directive: string, hexadecimal: boolean, width: Width, masm = false,
): string[] {
  const format = (value: number): string => {
    const unsigned = bits(value, width);
    if (!hexadecimal) return String(unsigned);
    const literal = hex(unsigned, width * 2);
    // MASM hex literals need a decimal digit before an initial A..F.
    return masm ? (/^[A-F]/.test(literal) ? '0' : '') + literal + 'h' : '$' + literal;
  };
  const lines: string[] = [];
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    lines.push(`    ${directive} ` + chunk(values, start, format));
  }
  return lines;
}

function languageArray(
  values: ArrayLike<number>, opening: string, closing: string, format: LiteralFormatter,
): string[] {
  const lines = [opening];
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    lines.push('    ' + chunk(values, start, format) +
      (start + VALUES_PER_LINE < values.length ? ',' : ''));
  }
  lines.push(closing);
  return lines;
}

/** Keep large Java initializers within the JVM's method and string limits. */
function javaArray(values: ArrayLike<number>, hexadecimal: boolean, width: Width): string[] {
  if (values.length <= JAVA_LITERAL_LIMIT) {
    return languageArray(values, 'int[] sineTable = new int[] {', '};',
      value => javaLiteral(value, hexadecimal, width));
  }
  const lines = [
    `int[] sineTable = new int[${values.length}];`,
    '{',
    '    // Chunked text keeps large tables within Java method and string limits.',
    '    String[] sineTableChunks = {',
  ];
  for (let start = 0; start < values.length; start += JAVA_VALUES_PER_CHUNK) {
    const tokens: string[] = [];
    for (let index = start; index < Math.min(start + JAVA_VALUES_PER_CHUNK, values.length); index++) {
      // parseInt accepts signed magnitudes, including -80000000 in base 16.
      tokens.push(signedLiteral(values[index]!, hexadecimal, '', width));
    }
    lines.push(`        "${tokens.join(',')}"${start + JAVA_VALUES_PER_CHUNK < values.length ? ',' : ''}`);
  }
  lines.push(
    '    };',
    '    int sineTableIndex = 0;',
    '    for (String sineTableChunk : sineTableChunks) {',
    '        for (String sineTableValue : sineTableChunk.split(",")) {',
    `            sineTable[sineTableIndex++] = Integer.parseInt(sineTableValue, ${hexadecimal ? 16 : 10});`,
    '        }',
    '    }',
    '}',
  );
  return lines;
}

function encodeBinary(values: ArrayLike<number>, width: Width, limit = Infinity): Uint8Array {
  const byteCount = values.length * width;
  if (byteCount > INT32_MAX) throw new RangeError('The binary export is too large.');
  const bytes = new Uint8Array(Math.min(byteCount, limit));
  const count = bytes.length / width;
  // DataView makes byte order explicit even on big-endian hosts.
  const view = new DataView(bytes.buffer);
  if (width === 1) {
    for (let i = 0; i < count; i++) bytes[i] = values[i]!;
  } else if (width === 2) {
    for (let i = 0; i < count; i++) view.setUint16(i * 2, values[i]!, true);
  } else {
    for (let i = 0; i < count; i++) view.setInt32(i * 4, values[i]!, true);
  }
  return bytes;
}

function binaryPreview(bytes: Uint8Array, type: ActualElementType, count: number): string {
  const total = count * typeInfo[type].width;
  const lines = [`${count} ${count === 1 ? 'element' : 'elements'} · ${typeInfo[type].name} · ${total} ${total === 1 ? 'byte' : 'bytes'} · little-endian`, ''];
  const shown = Math.min(total, BINARY_PREVIEW_BYTES);
  for (let offset = 0; offset < shown; offset += 16) {
    const line: string[] = [];
    for (let index = offset; index < Math.min(offset + 16, shown); index++) line.push(hex(bytes[index]!, 2));
    lines.push(hex(offset, 8) + '  ' + line.join(' '));
  }
  if (shown < total) {
    const remaining = total - shown;
    lines.push(`… ${remaining} additional ${remaining === 1 ? 'byte' : 'bytes'}; the saved file contains every element.`);
  }
  return lines.join('\n') + '\n';
}

function validateExport(values: ArrayLike<number>, settings: ExportSettings) {
  if (settings == null || typeof settings !== 'object' ||
      !formatIds.has(settings.format) ||
      (settings.numberBase !== 'decimal' && settings.numberBase !== 'hex') ||
      !elementTypeIds.has(settings.elementType)) {
    throw new TypeError('Unknown export format, number base or element type.');
  }
  const range = valueRange(values);
  const actualElementType = typeForRange(values, settings.elementType, range);
  const width = typeInfo[actualElementType].width;
  if (settings.format === 'turbo' && width !== 1) {
    throw new RangeError(
      'Turbo Assembler export supports only 8-bit elements. Select UInt8/Int8 for values in range ' +
      'or use another export format.',
    );
  }
  return { actualElementType, range };
}

function textSource(values: ArrayLike<number>, settings: ExportSettings, info: TypeInfo): TextSource {
  const width = info.width;
  const hexadecimal = settings.numberBase === 'hex';
  let parts: string[];
  switch (settings.format) {
    case 'kick': parts = kickList(values, hexadecimal, width); break;
    case 'csv': return { parts: csv(values, value => signedLiteral(value, hexadecimal, '0x', width)), separator: ',' };
    case 'turbo': parts = assemblyLines(values, '.byte', hexadecimal, width); break;
    case 'acme': parts = assemblyLines(values, width === 1 ? '!byte' : width === 2 ? '!word' : '!32', hexadecimal, width); break;
    case 'dasm': parts = assemblyLines(values, width === 1 ? 'dc.b' : width === 2 ? 'dc.w' : 'dc.l', hexadecimal, width); break;
    case 'masm': parts = assemblyLines(values, width === 1 ? 'db' : width === 2 ? 'dw' : 'dd', hexadecimal, width, true); break;
    case 'c':
      parts = languageArray(values, `#include <stdint.h>\n\nstatic const ${info.cName} sineTable[] = {`,
        '};', value => cLiteral(value, hexadecimal, width));
      break;
    case 'java':
      parts = javaArray(values, hexadecimal, width);
      break;
    case 'javascript':
      parts = languageArray(values, 'const sineTable = [', '];', value => signedLiteral(value, hexadecimal, '0x', width));
      break;
    default: throw new TypeError('Binary data does not have source text.');
  }
  return { parts, separator: '\n' };
}

/** Format a text preview without allocating UTF-8 bytes that will be discarded. */
export function exportText(values: ArrayLike<number>, settings: ExportSettings): string {
  const { actualElementType } = validateExport(values, settings);
  const info = typeInfo[actualElementType];
  if (settings.format === 'binary') {
    const bytes = encodeBinary(values, info.width, BINARY_PREVIEW_BYTES);
    return binaryPreview(bytes, actualElementType, values.length);
  }
  return joinSource(textSource(values, settings, info));
}

/** Export a completed calculation without changing or generating any sample. */
export function exportData(values: ArrayLike<number>, settings: ExportSettings): ExportResult {
  return exportWithRange(values, settings).exported;
}

/** The plot statistics and export validation use the same pass over the table. */
export function exportWithRange(values: ArrayLike<number>, settings: ExportSettings) {
  const { actualElementType, range } = validateExport(values, settings);
  return { ...range, exported: encodeExport(values, settings, actualElementType) };
}

function encodeExport(
  values: ArrayLike<number>, settings: ExportSettings, actualElementType: ActualElementType,
): ExportResult {
  const info = typeInfo[actualElementType];
  if (settings.format === 'binary') {
    const bytes = encodeBinary(values, info.width);
    return {
      text: binaryPreview(bytes, actualElementType, values.length), bytes,
      fileExtension: '.bin', mimeType: 'application/octet-stream', actualElementType, isBinary: true,
    };
  }
  const source = textSource(values, settings, info);
  const encoded = encodeSource(source);
  const fileExtension = extensions[settings.format];
  const mimeType = settings.format === 'csv' ? 'text/csv;charset=utf-8'
    : settings.format === 'javascript' ? 'text/javascript;charset=utf-8' : 'text/plain;charset=utf-8';
  return textResult(encoded.bytes, encoded.text, encoded.text === undefined ? source : undefined,
    { fileExtension, mimeType, actualElementType, isBinary: false });
}
