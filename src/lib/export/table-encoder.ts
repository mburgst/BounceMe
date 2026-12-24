import {
  TEXT_PREVIEW_LIMIT,
  BINARY_PREVIEW_BYTES,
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
import { previewPlan } from './preview';
import { formattedRows } from './literals';
import { decimalLayout, isDirective } from './source-layout';

function isList(
  format: ExportSettings['format'],
): format is Exclude<ExportSettings['format'], 'binary' | 'java' | 'javascript' | 'c'> {
  return format !== 'binary' && (format === 'csv' || format === 'kick' || isDirective(format));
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
  if (typeof source !== 'string' && settings.numberBase === 'decimal' && isList(settings.format)) {
    return yield* matchesDecimalList(
      values,
      source,
      decimalLayout(settings.format, typeInfo[type], values.length),
    );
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
  if (isList(settings.format)) return decimalList(values, decimalLayout(settings.format, info, values.length));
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
