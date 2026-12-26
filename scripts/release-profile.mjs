/** Select historical checks from the requested tag, never from untrusted ZIP contents.
 * Only published stable releases 2.0.9 through 2.0.36 use the old two-file layout.
 * Older releases skip checks for behavior introduced later. Prereleases and
 * unrecognized versions always use the current checks.
 * @param {string} [version]
 */
export function releaseProfile(version) {
  const historical = /^2\.0\.(9|[1-9]\d|1[01]\d|12[0-6])$/.exec(version ?? '');
  const patch = historical ? Number(historical[1]) : Infinity;
  const legacy = patch <= 36;
  return {
    shared: !legacy,
    scriptKiB: !legacy && patch <= 126 ? 136 : 144,
    warnKiB: patch > 126 ? 140 : undefined,
    accessibility: patch >= 17,
    mixer: patch >= 23,
    exportRecovery: patch >= 24,
    decimalMixer: patch >= 29,
    independentLevels: patch >= 34,
    downloadDuringCopy: patch >= 120,
  };
}

/**
 * Leave 4 KiB between the early warning and the hard stop for current builds.
 * @param {number} scriptBytes
 * @param {ReturnType<typeof releaseProfile>} profile
 * @param {(message: string) => void} [warn]
 */
export function checkScriptBudget(scriptBytes, profile, warn = console.warn) {
  if (scriptBytes > profile.scriptKiB * 1024) {
    throw new Error(`JavaScript exceeds ${profile.scriptKiB} KiB (${scriptBytes} bytes)`);
  }
  if (profile.warnKiB && scriptBytes >= profile.warnKiB * 1024) {
    warn(
      `::warning::JavaScript reached ${profile.warnKiB} KiB (${scriptBytes} of ${profile.scriptKiB * 1024} bytes)`,
    );
  }
}
