/**
 * Optional real C/C++ compiler audit plus JavaScript execution checks.
 * Run with: node --import tsx verification/native-export-audit.mjs
 * Override compiler executable paths with BOUNCEME_CC and BOUNCEME_CXX.
 * No compiler is downloaded; this is separate from the standard Node test suite.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compilerSource, workerValues } from './worker-download.mjs';

/** @type {[string, number[]][]} */
const fixtures = [
  ['int32', workerValues],
  ['uint8', [0, 1, 127, 128, 254, 255]],
  ['int8', [-128, -127, -1, 0, 1, 126, 127]],
  ['uint16', [0, 1, 255, 256, 32767, 32768, 65534, 65535]],
  ['int16', [-32768, -32767, -129, -128, -1, 0, 1, 127, 128, 32766, 32767]],
  [
    'int32',
    [-2147483648, -2147483647, -999999, -65536, -32768, -1, 0, 1, 32768, 65536, 999999, 2147483646, 2147483647],
  ],
];
const compilers = [
  { id: 'c', executable: process.env.BOUNCEME_CC || 'gcc', standard: 'c99' },
  { id: 'cpp', executable: process.env.BOUNCEME_CXX || 'g++', standard: 'c++11' },
];
const directory = mkdtempSync(join(tmpdir(), 'bounceme-native-export-'));
const reportPath = fileURLToPath(new URL('./native-export-audit.local.json', import.meta.url));
const report = {
  date: new Date().toISOString().slice(0, 10),
  scope:
    'Compile and execute C/C++ exports and execute JavaScript exports; compare every value with independent boundary fixtures.',
  status: 'running',
  compilerVersions: {},
  compilerFlags: ['-pedantic', '-Wall', '-Wextra', '-Werror'],
  /** @type {{language: string, standard?: string, elementType: string, numberBase: string,
   * count: number, compiled?: boolean, executed: boolean, passed: boolean}[]} */
  cases: [],
  limits: [
    'C/C++ compilation uses the host compilers and architecture, not every cross-compiler or target ABI.',
    'The cases cover boundary values for all five element types in both number bases, not maximum table lengths.',
    'No assembler or Java compiler is invoked by this audit.',
    'GCC-compatible C and C++ compilers are optional verification dependencies, not application or npm test dependencies.',
  ],
};

function execute(executable, args) {
  const result = spawnSync(executable, args, {
    cwd: directory,
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${executable} failed (${result.signal || result.status}): ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

try {
  for (const compiler of compilers) {
    report.compilerVersions[compiler.id] = execute(compiler.executable, ['--version']).split(/\r?\n/)[0];
  }
  for (const [elementType, values] of fixtures) {
    for (const numberBase of ['decimal', 'hex']) {
      const source = (await compilerSource(values, { format: 'c', elementType, numberBase })).text;
      const harness =
        source +
        '\n#include <stdio.h>\n#include <inttypes.h>\n' +
        'int main(void) {\n' +
        '    for (size_t i = 0; i < sizeof sineTable / sizeof sineTable[0]; i++) {\n' +
        '        printf("%" PRId32 "\\n", (int32_t)sineTable[i]);\n' +
        '    }\n' +
        '    return 0;\n}\n';
      const sourcePath = join(directory, 'table.c');
      const executablePath = join(directory, process.platform === 'win32' ? 'table.exe' : 'table');
      writeFileSync(sourcePath, harness);
      for (const compiler of compilers) {
        const result = {
          language: compiler.id,
          standard: compiler.standard,
          elementType,
          numberBase,
          count: values.length,
          compiled: false,
          executed: false,
          passed: false,
        };
        report.cases.push(result);
        execute(compiler.executable, [
          `-std=${compiler.standard}`,
          ...report.compilerFlags,
          sourcePath,
          '-o',
          executablePath,
        ]);
        result.compiled = true;
        const actual = execute(executablePath, []).trim().split(/\r?\n/).map(Number);
        result.executed = true;
        assert.deepEqual(actual, values, `${compiler.id}/${elementType}/${numberBase}`);
        result.passed = true;
      }
      const result = {
        language: 'javascript',
        elementType,
        numberBase,
        count: values.length,
        executed: false,
        passed: false,
      };
      report.cases.push(result);
      const javascript = (await compilerSource(values, { format: 'javascript', elementType, numberBase })).text;
      const actual = new Function(javascript + '\nreturn sineTable;')();
      result.executed = true;
      assert.deepEqual(actual, values, `javascript/${elementType}/${numberBase}`);
      result.passed = true;
    }
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
}

console.log(
  JSON.stringify(
    {
      status: report.status,
      cAndCppCases: report.cases.filter(item => item.language !== 'javascript' && item.passed).length,
      javascriptCases: report.cases.filter(item => item.language === 'javascript' && item.passed).length,
      report: reportPath,
      error: report.error,
    },
    null,
    2,
  ),
);
