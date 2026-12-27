import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Only remove the directory created by this invocation. Never search the
 * shared temp folder for names that look like prior or concurrent runs.
 * @template T
 * @param {(directory: string) => T | Promise<T>} run
 */
export async function withTestDirectory(run) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'bounceme-test-'));
  const original = lstatSync(directory, { bigint: true });
  async function cleanup() {
    const current = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
    if (!current) return;
    if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino)
      throw new Error('Test directory was replaced. Refusing to remove ' + directory);
    // On Windows a browser or compiler can briefly hold a file open after exit.
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  try {
    return await run(directory);
  } finally {
    await cleanup();
  }
}

async function runCommand(directory, command, args) {
  const child = spawn(command === 'node' ? process.execPath : command, args, {
    stdio: 'inherit',
    env: { ...process.env, BOUNCEME_TEST_DIR: directory, TEMP: directory, TMP: directory, TMPDIR: directory },
  });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const [code, signal] = await once(child, 'close');
    return code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) throw new Error('Usage: node scripts/test-temp.mjs <command> [arguments...]');
  process.exitCode = await withTestDirectory(directory => runCommand(directory, command, args));
}
