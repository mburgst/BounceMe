import type { EngineSnapshot } from '../lib/engine-task';
import { TEXT_PREVIEW_LIMIT } from '../lib/export/settings';
import { restoreEngineSnapshot } from '../lib/engine-transport';

// Keep at most two complete large-table exports for one waveform. Only bytes
// and preview text count toward the 4 MiB budget. Do not retain decoded source.
export class ExportHistory {
  private generationKey = '';
  private entries = new Map<string, EngineSnapshot>();
  private readonly budget = 4 * 1024 * 1024;

  select(generationKey: string, requestKey: string) {
    if (generationKey !== this.generationKey) {
      this.entries.clear();
      this.generationKey = generationKey;
    }
    const match = this.entries.get(requestKey);
    if (!match) return;
    this.entries.delete(requestKey);
    this.entries.set(requestKey, match);
    return restoreEngineSnapshot(match, match.generation);
  }

  remember(key: string, snapshot: EngineSnapshot) {
    if (snapshot.deferred || snapshot.generation.values.length <= TEXT_PREVIEW_LIMIT) return;
    const size = (item: EngineSnapshot) => item.exported.bytes.byteLength + item.previewText.length * 2;
    if (size(snapshot) > this.budget) return;
    const { bytes, fileExtension, mimeType, actualElementType, isBinary } = snapshot.exported;
    const stored = {
      ...snapshot,
      computeMs: 0,
      exported: { bytes, fileExtension, mimeType, actualElementType, isBinary, text: snapshot.previewText },
    };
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
