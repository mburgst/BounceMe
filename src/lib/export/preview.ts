import { BINARY_PREVIEW_BYTES, TEXT_PREVIEW_LIMIT, type ActualElementType, typeInfo } from './settings';

/** Use the type selected from the full table, even when only a prefix is visible. */
export function previewPlan(
  count: number,
  type: ActualElementType,
  binary: boolean,
  textLimit = TEXT_PREVIEW_LIMIT,
) {
  const width = typeInfo[type].width;
  const shown = Math.min(count, binary ? BINARY_PREVIEW_BYTES / width : textLimit);
  return { width, shown, limited: shown < count, binaryBytes: count * width };
}
