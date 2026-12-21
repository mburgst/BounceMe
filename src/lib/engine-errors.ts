/** A worker or transport failure can be retried without changing valid inputs. */
export class EngineWorkerError extends Error {
  override readonly name = 'EngineWorkerError';
}
