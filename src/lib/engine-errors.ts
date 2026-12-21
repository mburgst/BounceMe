/** A worker or transport failure can be retried without changing valid inputs. */
export class EngineWorkerError extends Error {
  override readonly name = 'EngineWorkerError';
}

/** Generation succeeded, but the selected format or element width cannot represent the result. */
export class ExportRangeError extends RangeError {
  override readonly name = 'ExportRangeError';
}
