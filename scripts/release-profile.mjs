/** Select historical checks from the requested tag, never from untrusted ZIP contents.
 * Only published stable releases 2.0.9 through 2.0.36 use the old two-file layout.
 * All other versions, including prereleases and local builds, use current rules. */
export function releaseProfile(version) {
  const legacy = /^2\.0\.(9|[12]\d|3[0-6])$/.exec(version);
  const patch = legacy ? Number(legacy[1]) : Infinity;
  return {
    shared: !legacy,
    scriptKiB: legacy ? 144 : 136,
    accessibility: patch >= 17,
    mixer: patch >= 23,
    exportRecovery: patch >= 24,
    decimalMixer: patch >= 29,
    independentLevels: patch >= 34,
  };
}
