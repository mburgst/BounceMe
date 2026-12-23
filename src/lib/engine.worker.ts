/// <reference lib="webworker" />
import { EngineSession } from './engine-task';
import type { WorkerInput, WorkerFailure } from './engine-protocol';
import { ExportRangeError } from './engine-errors';
import { prepareEngineResponse, type GenerationTransferState } from './engine-transport';

const session = new EngineSession();
const scope = self as unknown as DedicatedWorkerGlobalScope;
let transferred: GenerationTransferState | undefined;

scope.onmessage = (event: MessageEvent<WorkerInput>) => {
  if (event.data === 'releaseMixer') return session.releaseMixer();
  const { id, settings, exportSettings } = event.data;
  try {
    const snapshot = session.run(settings, exportSettings, event.data.previewOnly);
    const prepared = prepareEngineResponse(id, snapshot, transferred);
    scope.postMessage(prepared.response, prepared.transfer);
    transferred = prepared.state;
  } catch (error) {
    // An error reply does not invalidate an earlier successful transfer.
    // Commit a replacement generation only after its own delivery succeeds.
    const reply: WorkerFailure = {
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      kind: error instanceof ExportRangeError ? 'export' : undefined,
    };
    scope.postMessage(reply);
  }
};
