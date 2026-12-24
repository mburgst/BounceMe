import {
  BINARY_PREVIEW_BYTES,
  TEXT_PREVIEW_LIMIT,
  type ActualElementType,
  type ExportSettings,
  typeInfo,
} from './settings';

/** Callers bind this key to one immutable generation and the fixed UI preview size. */
export function previewKey(settings: ExportSettings, type: ActualElementType) {
  return [settings.format, settings.numberBase, type].join('/');
}

/** Use the type selected from the full table, even when only a prefix is visible. */
export function previewPlan(
  count: number,
  type: ActualElementType,
  binary: boolean,
  textLimit = TEXT_PREVIEW_LIMIT,
) {
  if (!Number.isSafeInteger(textLimit) || textLimit < 1)
    throw new RangeError('The preview limit must be a positive safe integer.');
  const width = typeInfo[type].width;
  const shown = Math.min(count, binary ? BINARY_PREVIEW_BYTES / width : textLimit);
  return { width, shown, limited: shown < count, binaryBytes: count * width };
}
