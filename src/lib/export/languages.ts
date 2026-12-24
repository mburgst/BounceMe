import { INT32_MIN, type Width, type TypeInfo } from './settings';
import { chunk, signedLiteral, VALUES_PER_LINE, type LiteralFormatter } from './literals';
const JAVA_LITERAL_LIMIT = 4096;
export const JAVA_VALUES_PER_CHUNK = 512;

export function cHeader(info: TypeInfo) {
  return `#include <stdint.h>\n\nstatic const ${info.cName} sineTable[] = {`;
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
  yield* javaHead(values.length);
  for (let start = 0; start < values.length; start += JAVA_VALUES_PER_CHUNK) {
    const tokens: string[] = [];
    for (let index = start; index < Math.min(start + JAVA_VALUES_PER_CHUNK, values.length); index++) {
      // parseInt accepts signed magnitudes, including -80000000 in base 16.
      tokens.push(signedLiteral(values[index]!, hexadecimal, '', width));
    }
    yield `        "${tokens.join(',')}"${start + JAVA_VALUES_PER_CHUNK < values.length ? ',' : ''}`;
  }
  yield* javaTail(hexadecimal);
}

export function javaHead(count: number) {
  return [
    `int[] sineTable = new int[${count}];`,
    '{',
    '    // Chunked text keeps large tables within Java method and string limits.',
    '    String[] sineTableChunks = {',
  ];
}

export function javaTail(hexadecimal: boolean) {
  return [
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

export function languageRows(
  values: ArrayLike<number>,
  language: 'java' | 'c' | 'javascript',
  hexadecimal: boolean,
  info: TypeInfo,
) {
  const { width } = info;
  if (language === 'java') return javaArray(values, hexadecimal, width);
  if (language === 'c')
    return languageArray(values, cHeader(info), '};', value => cLiteral(value, hexadecimal, width));
  return languageArray(values, 'const sineTable = [', '];', value =>
    signedLiteral(value, hexadecimal, '0x', width),
  );
}
