// Optional integration audit: node --import tsx verification/java-export-audit.mjs
// Requires a JDK with com.sun.tools.javac.Main; set BOUNCEME_JAVA if needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compilerSource, workerCount, workerValues } from './worker-download.mjs';

const java = process.env.BOUNCEME_JAVA || 'java';
const directory = mkdtempSync(join(tmpdir(), 'bounceme-java-audit-'));
const reportPath = new URL('./java-export-audit.local.json', import.meta.url);
const report = {
  date: new Date().toISOString().slice(0, 10),
  scope: 'Compile and execute Java exports, checking every value by SHA-256 of big-endian Int32 bytes.',
  status: 'running',
  javaVersion: '',
  /** @type {{count: number, numberBase: string, context: string, sourceBytes: number,
   * classBytes: number, sha256: string, compiled: boolean, executed: boolean, passed: boolean}[]} */
  cases: [],
  limits: [
    'The Java compiler is an optional verification dependency, not an application or npm test dependency.',
    'The maximum checked length is the application limit of 999999 values.',
    'Method-local and instance-field contexts are checked; callers must retain the generated initialization block.',
  ],
};

function run(args) {
  const result = spawnSync(java, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `Java command failed (${result.status}): ${args.join(' ')}\n${result.stderr}\n${result.stdout}`,
    );
  }
  return { stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function data(count) {
  const values = Int32Array.from(
    { length: count },
    (_, index) => Math.imul(index + 1, 0x9e3779b9) ^ Math.imul(index, 0x85ebca6b),
  );
  values.set([-2147483648, 2147483647, -1, 0, 1]);
  values[count - 1] = -2147483648;
  return values;
}

function expectedHash(values) {
  const bytes = Buffer.alloc(values.length * 4);
  for (let index = 0; index < values.length; index++) bytes.writeInt32BE(values[index], index * 4);
  return createHash('sha256').update(bytes).digest('hex');
}

function wrapper(name, exported, context) {
  const initialization = exported
    .trimEnd()
    .split('\n')
    .map(line => `    ${line}`)
    .join('\n');
  const declaration =
    context === 'method'
      ? `    static int[] makeTable() {\n${initialization}\n        return sineTable;\n    }`
      : initialization;
  const expression = context === 'method' ? 'makeTable()' : `new ${name}().sineTable`;
  return `public class ${name} {
${declaration}
    public static void main(String[] args) throws Exception {
        int[] actual = ${expression};
        java.nio.ByteBuffer bytes = java.nio.ByteBuffer.allocate(actual.length * 4);
        for (int value : actual) bytes.putInt(value);
        byte[] hash = java.security.MessageDigest.getInstance("SHA-256").digest(bytes.array());
        StringBuilder hexadecimal = new StringBuilder();
        for (byte value : hash) hexadecimal.append(String.format("%02x", value & 255));
        System.out.println(actual.length + ":" + hexadecimal);
    }
}
`;
}

try {
  const version = run(['-version']);
  report.javaVersion = version.stderr || version.stdout;
  for (const count of [4096, 4097, workerCount, 12000, 999999]) {
    const values = count === workerCount ? workerValues : data(count);
    const hash = expectedHash(values);
    for (const numberBase of ['decimal', 'hex']) {
      const exported = await compilerSource(values, { format: 'java', numberBase, elementType: 'int32' });
      for (const context of ['method', 'field']) {
        const name = `Audit_${count}_${numberBase}_${context}`;
        const path = join(directory, `${name}.java`);
        writeFileSync(path, wrapper(name, exported.text, context));
        run(['-Xmx512m', 'com.sun.tools.javac.Main', '-encoding', 'UTF-8', '-d', directory, path]);
        const actual = run(['-Xmx512m', '-cp', directory, name]).stdout;
        assert.equal(actual, `${count}:${hash}`, `${name}: generated values differ`);
        const result = {
          count,
          numberBase,
          context,
          sourceBytes: exported.bytes.length,
          classBytes: statSync(join(directory, `${name}.class`)).size,
          sha256: hash,
          compiled: true,
          executed: true,
          passed: true,
        };
        report.cases.push(result);
        console.log(JSON.stringify(result));
      }
    }
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  rmSync(directory, { recursive: true, force: true });
}
