/**
 * The name of a camera in the camera list. The engine sends the names set in
 * "Gesture Engine/.env" (e.g. "Reolink CCTV", "Laptop Webcam"); these are only
 * for an engine that sends none.
 */
export function getCameraSourceLabel(source, labels = {}) {
  if (labels[source]) return labels[source];
  if (source === 'cctv') return 'CCTV 1';
  if (source.startsWith('cctv_')) return `CCTV ${source.slice(5)}`;
  if (source === 'webcam') return 'Webcam';
  if (source === 'phone') return 'Phone camera';
  return source;
}
