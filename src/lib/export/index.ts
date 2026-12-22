import {
  TEXT_PREVIEW_LIMIT,
  BINARY_PREVIEW_BYTES,
  type Width,
  type TypeInfo,
  type ActualElementType,
  exportMetadata,
  type ExportSettings,
  type ExportResult,
  INT32_MIN,
  INT32_MAX,
  typeInfo,
  validateExport,
} from './settings';
export {
  TEXT_PREVIEW_LIMIT,
  BINARY_PREVIEW_BYTES,
  type ExportFormat,
  type ElementType,
  type ActualElementType,
  type ExportSettings,
  type ExportResult,
  exportFormats,
  elementTypes,
  defaultExportSettings,
  resolveElementType,
} from './settings';
import {
  encodeSource,
  joinSource,
  textResult,
  encodeWorkerRows,
  decimalList,
  type TextSource,
} from './text-encoding';

const VALUES_PER_LINE = 16;
const JAVA_LITERAL_LIMIT = 4096;
const JAVA_VALUES_PER_CHUNK = 512;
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
  return hexadecimal && value === INT32_MIN ? 'Integer.MIN_VALUE' : signedLiteral(value, hexadecimal, '0x', width);
}

type LiteralFormatter = (value: number) => string;
function chunk(values: ArrayLike<number>, start: number, format: LiteralFormatter, separator = ', '): string {
  const result: string[] = [];
  for (let index = start; index < Math.min(start + VALUES_PER_LINE, values.length); index++) {
    result.push(format(values[index]!));
  }
  return result.join(separator);
}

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

function* kickList(values: ArrayLike<number>, hexadecimal: boolean, width: Width): Iterable<string> {
  yield '.var sineTable = List()';
  const format = (value: number) => signedLiteral(value, hexadecimal, '$', width);
  const decimal = !hexadecimal && values instanceof Int32Array && ArrayBuffer.isView(values) ? values : null;
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    const row = decimal
      ? decimal.subarray(start, start + VALUES_PER_LINE).join(', ')
      : chunk(values, start, format);
    yield '.eval sineTable.add(' + row + ')';
  }
}

function* assemblyLines(
  values: ArrayLike<number>,
  directive: string,
  hexadecimal: boolean,
  width: Width,
  masm = false,
): Iterable<string> {
  const format = (value: number): string => {
    const unsigned = bits(value, width);
    if (!hexadecimal) return String(unsigned);
    const literal = hex(unsigned, width * 2);
    // MASM hex literals need a decimal digit before an initial A..F.
    return masm ? (/^[A-F]/.test(literal) ? '0' : '') + literal + 'h' : '$' + literal;
  };

  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    yield `    ${directive} ` + chunk(values, start, format);
  }
}

function* languageArray(
  values: ArrayLike<number>,
  opening: string,
  closing: string,
  format: LiteralFormatter,
): Iterable<string> {
  yield opening;
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    yield '    ' + chunk(values, start, format) + (start + VALUES_PER_LINE < values.length ? ',' : '');
  }
  yield closing;
}

/** Keep large Java initializers within the JVM's method and string limits. */
function* javaArray(values: ArrayLike<number>, hexadecimal: boolean, width: Width): Iterable<string> {
  if (values.length <= JAVA_LITERAL_LIMIT) {
    yield* languageArray(values, 'int[] sineTable = new int[] {', '};', value =>
      javaLiteral(value, hexadecimal, width),
    );
    return;
  }
  yield* [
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
    yield `        "${tokens.join(',')}"${start + JAVA_VALUES_PER_CHUNK < values.length ? ',' : ''}`;
  }
  yield* [
    '    };',
    '    int sineTableIndex = 0;',
    '    for (String sineTableChunk : sineTableChunks) {',
    '        for (String sineTableValue : sineTableChunk.split(",")) {',
    `            sineTable[sineTableIndex++] = Integer.parseInt(sineTableValue, ${hexadecimal ? 16 : 10});`,
    '        }',
    '    }',
    '}',
  ];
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
  const lines = [
    `${count} ${count === 1 ? 'element' : 'elements'} · ${typeInfo[type].name} · ${total} ${total === 1 ? 'byte' : 'bytes'} · little-endian`,
    '',
  ];
  const shown = Math.min(total, BINARY_PREVIEW_BYTES);
  for (let offset = 0; offset < shown; offset += 16) {
    const line: string[] = [];
    for (let index = offset; index < Math.min(offset + 16, shown); index++) line.push(hex(bytes[index]!, 2));
    lines.push(hex(offset, 8) + '  ' + line.join(' '));
  }
  if (shown < total) {
    const remaining = total - shown;
    lines.push(
      `… ${remaining} additional ${remaining === 1 ? 'byte' : 'bytes'}; the saved file contains every element.`,
    );
  }
  return lines.join('\n') + '\n';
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
      parts = assemblyLines(values, '.byte', hexadecimal, width);
      break;
    case 'acme':
      parts = assemblyLines(values, width === 1 ? '!byte' : width === 2 ? '!word' : '!32', hexadecimal, width);
      break;
    case 'dasm':
      parts = assemblyLines(values, width === 1 ? 'dc.b' : width === 2 ? 'dc.w' : 'dc.l', hexadecimal, width);
      break;
    case 'masm':
      parts = assemblyLines(values, width === 1 ? 'db' : width === 2 ? 'dw' : 'dd', hexadecimal, width, true);
      break;
    case 'c':
      parts = languageArray(
        values,
        `#include <stdint.h>\n\nstatic const ${info.cName} sineTable[] = {`,
        '};',
        value => cLiteral(value, hexadecimal, width),
      );
      break;
    case 'java':
      parts = javaArray(values, hexadecimal, width);
      break;
    case 'javascript':
      parts = languageArray(values, 'const sineTable = [', '];', value =>
        signedLiteral(value, hexadecimal, '0x', width),
      );
      break;
    default:
      throw new TypeError('Binary data does not have source text.');
  }
  return { parts, separator: '\n' };
}

/** Source formats use ASCII literals. Check one bounded row at a time, including
 * delimiters and the final newline, without decoding or copying the whole file. */
export function matchesSource(
  values: Int32Array,
  settings: ExportSettings,
  type: ActualElementType,
  source: string | Uint8Array,
) {
  const { parts, separator } = formattedRows(values, settings, typeInfo[type]);
  let offset = 0;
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
  return encodeExport(values, settings, actualElementType);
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
    const deferred =
      previewLimit !== undefined &&
      (binary
        ? values.length * typeInfo[actualElementType].width > BINARY_PREVIEW_BYTES
        : values.length > previewLimit);
    // The full range selects the type and validates even undisplayed values.
    const source = deferred && !binary ? values.subarray(0, previewLimit) : values;
    return { min, max, deferred, exported: encodeExport(source, settings, actualElementType, deferred, true) };
  }
}

function encodeExport(
  values: ArrayLike<number>,
  settings: ExportSettings,
  actualElementType: ActualElementType,
  previewOnly = false,
  workerOwned = false,
): ExportResult {
  const info = typeInfo[actualElementType];
  const metadata = { ...exportMetadata(settings.format), actualElementType };
  if (settings.format === 'binary') {
    const bytes = encodeBinary(values, info.width, previewOnly ? BINARY_PREVIEW_BYTES : undefined);
    return {
      text: binaryPreview(bytes, actualElementType, values.length),
      bytes: previewOnly ? new Uint8Array(0) : bytes,
      ...metadata,
    };
  }
  if (workerOwned && !previewOnly && values.length > TEXT_PREVIEW_LIMIT) {
    if (
      values instanceof Int32Array &&
      settings.numberBase === 'decimal' &&
      (settings.format === 'csv' || settings.format === 'kick')
    ) {
      const bytes = decimalList(values, settings.format === 'kick', VALUES_PER_LINE);
      return textResult(bytes, undefined, undefined, metadata);
    }
    const { parts, separator } = formattedRows(values, settings, info);
    const bytes = encodeWorkerRows(parts, separator, values.length);
    return textResult(bytes, undefined, undefined, metadata);
  }
  const source = textSource(values, settings, info);
  if (previewOnly)
    return {
      text: joinSource(source),
      bytes: new Uint8Array(0),
      ...metadata,
    };
  const encoded = encodeSource(source);
  return textResult(encoded.bytes, encoded.text, encoded.text === undefined ? source : undefined, metadata);
}
