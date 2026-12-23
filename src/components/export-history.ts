import type { EngineSnapshot, EngineTransportSnapshot } from '../lib/engine-task';
import { packSnapshot, restoreEngineSnapshot } from '../lib/engine-transport';
import type { ActiveCalculation, CalculationRequest } from './result-state';

// Keep at most two complete large-table exports for one waveform. Only bytes
// and preview text count toward the 4 MiB budget. Do not retain decoded source.
export class ExportHistory {
  private outputKey = '';
  private entries = new Map<string, EngineTransportSnapshot>();
  private readonly budget = 4 * 1024 * 1024;

  resolvePreview(task: CalculationRequest, preview: EngineSnapshot, current: ActiveCalculation | null) {
    // Keep an oversized file only while it is the active output. A chart-only
    // recovery has an empty request key and must never supply an export.
    if (
      current?.requestKey &&
      !current.snapshot.deferred &&
      task.outputKey === current.request.outputKey &&
      task.fileKey === current.request.fileKey &&
      preview.generation.values === current.snapshot.generation.values
    ) {
      const { exported, fileBytes } = current.snapshot;
      return { ...preview, exported, fileBytes, deferred: false };
    }
    return this.select(task.outputKey, task.fileKey, preview.generation) ?? preview;
  }

  select(outputKey: string, fileKey: string, generation?: EngineSnapshot['generation']) {
    if (outputKey !== this.outputKey) {
      this.entries.clear();
      this.outputKey = outputKey;
    }
    const match = this.entries.get(fileKey);
    if (!match || !generation) return;
    this.entries.delete(fileKey);
    this.entries.set(fileKey, match);
    return restoreEngineSnapshot(match, generation);
  }

  remember(key: string, snapshot: EngineSnapshot) {
    if (snapshot.deferred || !snapshot.previewLimited) return;
    const size = (item: EngineTransportSnapshot) => item.exported.bytes.byteLength + item.previewText.length * 2;
    if (size(snapshot) > this.budget) return;
    const stored = packSnapshot(snapshot, null);
    stored.computeMs = 0;
    this.entries.delete(key);
    this.entries.set(key, stored);
    while (
      this.entries.size > 2 ||
      [...this.entries.values()].reduce((sum, item) => sum + size(item), 0) > this.budget
    ) {
      this.entries.delete(this.entries.keys().next().value!);
    }
  }
}
