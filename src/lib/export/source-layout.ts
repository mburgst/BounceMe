import type { ExportFormat, TypeInfo, Width } from './settings';

export type TextFormat = Exclude<ExportFormat, 'binary'>;
export const C_INT32_MIN = 'INT32_MIN';
export const JAVA_LITERAL_LIMIT = 4096;
// Both separators start with the same ASCII comma.
export const COMMA = 44;
const columns = 16;
const separator = ', ';
const indent = '    ';

interface SourceLayout {
  head: string;
  separator: ',' | ', ';
  row: string;
  tail: string;
  columns: number;
}

/** One row boundary replaces one value separator. Callers add the final newline. */
export function sourceLayout(
  format: TextFormat,
  info: TypeInfo,
  count: number,
  hexadecimal: boolean,
): SourceLayout {
  switch (format) {
    case 'csv':
      // Even 4096 signed Int32 literals fit in one encoding block.
      return { head: '', separator: ',', row: ',', tail: '', columns: 4096 };
    case 'kick': {
      const open = '.eval sineTable.add(';
      return { head: '.var sineTable = List()\n' + open, separator, row: ')\n' + open, tail: ')', columns };
    }
    case 'java':
      if (count > JAVA_LITERAL_LIMIT) return javaChunks(count, hexadecimal);
      return initializer('int[] sineTable = new int[] {', '};');
    case 'c':
      return initializer(`#include <stdint.h>\n\nstatic const ${info.cName} sineTable[] = {`, '};');
    case 'javascript':
      return initializer('const sineTable = [', '];');
    default: {
      const { width } = info;
      const directive = {
        turbo: '.byte',
        acme: width === 1 ? '!byte' : width === 2 ? '!word' : '!32',
        dasm: width === 1 ? 'dc.b' : width === 2 ? 'dc.w' : 'dc.l',
        masm: width === 1 ? 'db' : width === 2 ? 'dw' : 'dd',
      }[format];
      const head = indent + directive + ' ';
      return { head, separator, row: '\n' + head, tail: '', columns };
    }
  }
}

function initializer(open: string, close: string): SourceLayout {
  return { head: open + '\n' + indent, separator, row: ',\n' + indent, tail: '\n' + close, columns };
}

/** Keep generated methods and string constants below the JVM limits. */
function javaChunks(count: number, hexadecimal: boolean): SourceLayout {
  return {
    head: [
      `int[] sineTable = new int[${count}];`,
      '{',
      '    // Chunked text keeps large tables within Java method and string limits.',
      '    String[] sineTableChunks = {',
      '        "',
    ].join('\n'),
    separator: ',',
    row: '",\n        "',
    tail: [
      '"',
      '    };',
      '    int sineTableIndex = 0;',
      '    for (String sineTableChunk : sineTableChunks) {',
      '        for (String sineTableValue : sineTableChunk.split(",")) {',
      `            sineTable[sineTableIndex++] = Integer.parseInt(sineTableValue, ${hexadecimal ? 16 : 10});`,
      '        }',
      '    }',
      '}',
    ].join('\n'),
    columns: 512,
  };
}

/** Only memory directives store two's-complement bits at the requested width. */
export function byteLayout(format: TextFormat, info: TypeInfo, count: number, hexadecimal = false) {
  const layout = sourceLayout(format, info, count, hexadecimal);
  return {
    ...layout,
    width: info.width,
    csv: format === 'csv',
    memoryWidth: isDirective(format) ? info.width : undefined,
    c: format === 'c',
    space: layout.separator === ', ' ? 32 : 0,
  };
}
export type ByteLayout = ReturnType<typeof byteLayout>;

export function punctuationSize({ head, separator, row, tail, columns }: SourceLayout, count: number) {
  const breaks = Math.floor((count - 1) / columns);
  return head.length + (count - 1 - breaks) * separator.length + breaks * row.length + tail.length + 1;
}

// Memory directives hold the validated bits. Language literals retain their sign.
export function isDirective(format: TextFormat) {
  return format === 'turbo' || format === 'acme' || format === 'dasm' || format === 'masm';
}

export function unsigned(value: number, width: Width) {
  return width === 1 ? value & 255 : width === 2 ? value & 65535 : value >>> 0;
}

export function hexPrefix(format: TextFormat, count: number) {
  if (format === 'masm' || (format === 'java' && count > JAVA_LITERAL_LIMIT)) return '';
  return isDirective(format) || format === 'kick' ? '$' : '0x';
}

// MASM needs a leading digit when the top nibble is A through F.
export function masmDigit(value: number, width: Width) {
  return ((value >>> (width * 8 - 4)) & 15) >= 10;
}

// A C long has at least 32 bits even on a 16-bit target.
export function needsLong(value: number) {
  return value < -32767;
}
export function ascii(target: Uint8Array, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) target[offset++] = text.charCodeAt(i);
  return offset;
}

/** CSV has one punctuation byte per value. Replace the last comma with LF. */
export function finishCsv(bytes: Uint8Array, offset: number) {
  if (offset !== bytes.length) throw new Error('Incorrect CSV export size.');
  bytes[offset - 1] = 10;
  return bytes;
}
