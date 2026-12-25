/** Select historical checks from the requested tag, never from untrusted ZIP contents.
 * Only published stable releases 2.0.9 through 2.0.36 use the old two-file layout.
 * Older releases skip checks for behavior introduced later. Prereleases and
 * unrecognized versions always use the current checks. */
export function releaseProfile(version) {
  const historical = /^2\.0\.(9|[1-9]\d|1[01]\d)$/.exec(version);
  const patch = historical ? Number(historical[1]) : Infinity;
  const legacy = patch <= 36;
  return {
    shared: !legacy,
    scriptKiB: legacy ? 144 : 136,
    accessibility: patch >= 17,
    mixer: patch >= 23,
    exportRecovery: patch >= 24,
    decimalMixer: patch >= 29,
    independentLevels: patch >= 34,
    downloadDuringCopy: patch >= 120,
  };
}
