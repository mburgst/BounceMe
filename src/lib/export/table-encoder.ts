import {
  TEXT_PREVIEW_LIMIT,
  BINARY_PREVIEW_BYTES,
  type Width,
  type TypeInfo,
  type ActualElementType,
  exportMetadata,
  type ExportSettings,
  type ExportResult,
  typeInfo,
  validateExport,
} from './settings';
import {
  encodeSource,
  joinSource,
  textResult,
  encodeWorkerRows,
  decimalList,
  matchesDecimalList,
  type TextSource,
} from './text-encoding';
import { encodeBinary, binaryPreview } from './binary';
import { encodeHex, matchesHex } from './hex-encoding';
import { languageRows } from './languages';
import { assemblyRows, kickList } from './assembly';
import { previewPlan } from './preview';
import { VALUES_PER_LINE, chunk, signedLiteral } from './literals';

function* csv(values: ArrayLike<number>, hexadecimal: boolean, width: Width): Iterable<string> {
  // Native joins avoid one temporary JS array per 16 values. Even 4096
  // signed Int32 literals plus separators fit within one encoding block.
  if (!hexadecimal && values instanceof Int32Array && ArrayBuffer.isView(values)) {
    const size = 4096;
    for (let i = 0; i < values.length; i += size) yield values.subarray(i, i + size).join(',');
    return;
  }
  const format = (value: number) => signedLiteral(value, hexadecimal, '0x', width);

  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    yield chunk(values, start, format, ',');
  }
}

function formattedRows(values: ArrayLike<number>, settings: ExportSettings, info: TypeInfo) {
  const width = info.width;
  const hexadecimal = settings.numberBase === 'hex';
  let parts: Iterable<string>;
  switch (settings.format) {
    case 'kick':
      parts = kickList(values, hexadecimal, width);
      break;
    case 'csv':
      return { parts: csv(values, hexadecimal, width), separator: ',' };
    case 'turbo':
    case 'acme':
    case 'dasm':
    case 'masm':
      parts = assemblyRows(values, settings.format, hexadecimal, width);
      break;
    case 'c':
    case 'java':
    case 'javascript':
      parts = languageRows(values, settings.format, hexadecimal, info);
      break;
    default:
      throw new TypeError('Binary data does not have source text.');
  }
  return { parts, separator: '\n' };
}

/** Source formats use ASCII literals. Check one bounded row at a time, including
 * delimiters and the final newline, without decoding or copying the whole file. */
export function* matchesSource(
  values: Int32Array,
  settings: ExportSettings,
  type: ActualElementType,
  source: string | Uint8Array,
) {
  if (
    typeof source !== 'string' &&
    settings.numberBase === 'hex' &&
    settings.format !== 'binary' &&
    values.length > TEXT_PREVIEW_LIMIT
  ) {
    return yield* matchesHex(values, settings.format, typeInfo[type], source);
  }
  if (
    typeof source !== 'string' &&
    settings.numberBase === 'decimal' &&
    (settings.format === 'csv' || settings.format === 'kick')
  ) {
    return yield* matchesDecimalList(values, source, settings.format === 'kick', VALUES_PER_LINE);
  }
  const { parts, separator } = formattedRows(values, settings, typeInfo[type]);
  let offset = 0;
  let checkpoint = 8192;
  function consume(row: string) {
    if (typeof source === 'string') {
      if (!source.startsWith(row, offset)) return false;
      offset += row.length;
    } else {
      for (let i = 0; i < row.length; i++) {
        if (source[offset++] !== row.charCodeAt(i)) return false;
      }
    }
    return true;
  }
  for (const row of parts) {
    if (offset && !consume(separator)) return false;
    if (!consume(row)) return false;
    if (offset >= checkpoint) {
      checkpoint = offset + 8192;
      yield;
    }
  }
  return consume('\n') && offset === source.length;
}

function textSource(values: ArrayLike<number>, settings: ExportSettings, info: TypeInfo): TextSource {
  const { parts, separator } = formattedRows(values, settings, info);
  return { parts: [...parts], separator };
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
  const { actualElementType } = validateExport(values, settings);
  if (settings.format === 'binary') return binaryResult(values, actualElementType, false);
  // Direct callers can transfer or change the bytes and still request the original text.
  const source = textSource(values, settings, typeInfo[actualElementType]);
  const encoded = encodeSource(source);
  return textResult(encoded.bytes, encoded.text, encoded.text === undefined ? source : undefined, {
    ...exportMetadata(settings.format),
    actualElementType,
  });
}

function binaryResult(
  values: ArrayLike<number>,
  actualElementType: ActualElementType,
  previewOnly: boolean,
): ExportResult {
  const bytes = encodeBinary(
    values,
    typeInfo[actualElementType].width,
    previewOnly ? BINARY_PREVIEW_BYTES : undefined,
  );
  return {
    text: binaryPreview(bytes, actualElementType, values.length),
    bytes: previewOnly ? new Uint8Array(0) : bytes,
    ...exportMetadata('binary'),
    actualElementType,
  };
}

/** Per worker. Only the engine owns these immutable arrays, never cache external inputs. */
export class TableEncoder {
  private last?: { source: Int32Array; min: number; max: number };
  encode(values: Int32Array, settings: ExportSettings, previewLimit?: number) {
    const known = this.last?.source === values ? this.last : undefined;
    const {
      actualElementType,
      range: { min, max },
    } = validateExport(values, settings, known);
    this.last = { source: values, min, max };
    const binary = settings.format === 'binary';
    const plan = previewPlan(values.length, actualElementType, binary, previewLimit);
    const deferred = previewLimit !== undefined && plan.limited;
    // The full range selects the type and validates even undisplayed values.
    const source = deferred && !binary ? values.subarray(0, plan.shown) : values;
    return {
      min,
      max,
      plan,
      deferred,
      exported: binary
        ? binaryResult(source, actualElementType, deferred)
        : workerText(source, settings, actualElementType, deferred),
    };
  }
}

function workerSource(values: Int32Array, settings: ExportSettings, info: TypeInfo) {
  if (settings.numberBase === 'hex' && settings.format !== 'binary')
    return encodeHex(values, settings.format, info);
  if (settings.format === 'csv' || settings.format === 'kick')
    return decimalList(values, settings.format === 'kick', VALUES_PER_LINE);
  const { parts, separator } = formattedRows(values, settings, info);
  return encodeWorkerRows(parts, separator, values.length);
}

function workerText(
  values: Int32Array,
  settings: ExportSettings,
  actualElementType: ActualElementType,
  previewOnly: boolean,
): ExportResult {
  const info = typeInfo[actualElementType];
  const metadata = { ...exportMetadata(settings.format), actualElementType };
  if (!previewOnly && values.length > TEXT_PREVIEW_LIMIT) {
    return textResult(workerSource(values, settings, info), undefined, undefined, metadata);
  }
  // The text is already needed by the preview. Only encode it for a complete file.
  const text = joinSource(textSource(values, settings, info));
  return { text, bytes: previewOnly ? new Uint8Array(0) : new TextEncoder().encode(text), ...metadata };
}
