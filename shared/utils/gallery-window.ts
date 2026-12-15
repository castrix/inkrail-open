// Retain seven rows on a typical three-column phone. Extra rows have only
// placeholders until their image area intersects the scroll panel.
export const galleryPreviewSize = 21

export function galleryWindow(count: number, columns: number, pitch: number, imageHeight: number, top: number, bottom: number) {
  const rowCount = Math.ceil(count / columns)
  // A tile has a 1px border. A footer or gap on its own isn't a visible image.
  const first = Math.max(0, Math.floor((top + pitch - imageHeight - 1) / pitch))
  const after = Math.max(0, Math.min(rowCount, Math.ceil((bottom - 1) / pitch)))
  const capacity = Math.max(Math.ceil(galleryPreviewSize / columns), after - first + 4)
  const start = Math.max(0, Math.min(first - 2, rowCount - capacity))
  const end = Math.min(rowCount, start + capacity)
  return {
    start: start * columns, end: Math.min(count, end * columns),
    visibleStart: Math.min(count, first * columns), visibleEnd: Math.min(count, after * columns),
    before: start * pitch, after: (rowCount - end) * pitch
  }
}
