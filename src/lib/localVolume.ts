// Older local imports retain the EPUB title even when the volume column is empty.
export function localVolumeNumber(title?: string | null) {
  return title?.match(/\bvol(?:ume)?\.?\s*(\d+)\b/i)?.[1].replace(/^0+(?=\d)/, '');
}
