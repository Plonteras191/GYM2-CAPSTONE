import { aiEngineFetch } from '../../utils/aiEngine';

// Each enrollment photo is checked before it is kept, so a dark or blurry
// face (which the camera later cannot recognize, or mistakes for someone
// else) cannot be enrolled. Only clear problems reject a photo:
//   - no face (front views) or more than one face in the photo
//   - the face is too dark, or very blurry
// The limits sit below every good photo enrolled so far (face brightness
// 61-126, sharpness 117-558) and above dim, grainy ones taken in a dark room
// (brightness 52, sharpness 25-26); the photos that failed recognition in
// November had brightness 16 and sharpness 17. Measured 2026-12-09 with the
// engine's detector. Distance and head angle never reject a photo.
//
// The AI engine checks the face itself. When it cannot be reached (e.g. the
// website opened on another computer), the browser checks the brightness and
// sharpness of the middle of the photo instead.

const ENGINE_TIMEOUT_MS = 6000;
export const DARK_LIMIT = 55;
export const BLUR_LIMIT = 30;
// A side view may be turned too far for the face detector: only the front
// views must have a face found.
const FRONT_VIEWS = new Set(['front', 'chin down']);

export const PHOTO_PROBLEMS = {
  no_face: 'No face found. Look at the camera with the whole face in the frame.',
  many_faces: 'More than one face in the photo. Only the member should be in the frame.',
  too_dark: 'Too dark. Turn on a light or face a window. Avoid light from behind.',
  blurry: 'Too blurry. Hold still and try again.',
};

/**
 * The problems that reject a photo, from its face brightness and sharpness
 * (0-255 and variance of the Laplacian). A dark face also looks blurry: only
 * "too dark" is given then.
 */
export function lightProblems(brightness, sharpness) {
  if (brightness < DARK_LIMIT) return ['too_dark'];
  if (sharpness < BLUR_LIMIT) return ['blurry'];
  return [];
}

/**
 * Check one face photo before it is kept.
 * Returns { blocked, messages: string[], offline }.
 */
export async function checkFacePhoto(dataUrl, viewLabel) {
  const isFrontView = FRONT_VIEWS.has(String(viewLabel || '').toLowerCase());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENGINE_TIMEOUT_MS);
  let result;
  try {
    const response = await aiEngineFetch('/check_enrollment_view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl, view: viewLabel }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Engine check failed (${response.status})`);
    result = await response.json();
  } catch {
    return verdict(await measureInBrowser(dataUrl), true);
  } finally {
    clearTimeout(timer);
  }

  const codes = (result.issues || []).map(issue => issue.code);
  const faces = Number(result.metrics?.faces) || 0;
  if (faces === 0) {
    // The detector missed the face: a front view must show one; for a side
    // view, at least the light is checked.
    return isFrontView ? verdict(['no_face'], false) : verdict(await measureInBrowser(dataUrl), false);
  }
  if (codes.includes('many_faces')) return verdict(['many_faces'], false);
  return verdict(lightProblems(Number(result.metrics?.brightness) || 0, Number(result.metrics?.sharpness) || 0), false);
}

function verdict(problems, offline) {
  return { blocked: problems.length > 0, messages: problems.map(code => PHOTO_PROBLEMS[code]), offline };
}

/** The light problems of the middle of the photo (where the face is), measured in the browser. */
async function measureInBrowser(dataUrl) {
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  }).catch(() => null);
  if (!image) return [];

  // The middle 60% of the square photo, scaled to 100 px like the engine does.
  const size = 100;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return [];
  const crop = Math.min(image.width, image.height) * 0.6;
  context.drawImage(image, (image.width - crop) / 2, (image.height - crop) / 2, crop, crop, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  return lightProblems(...measureGray(data, size));
}

/** [brightness, sharpness] of RGBA pixels of a size x size square. */
export function measureGray(rgba, size) {
  const gray = new Float32Array(size * size);
  let sum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    sum += gray[i];
  }
  // Variance of the Laplacian (higher = sharper).
  const laplacian = [];
  for (let y = 1; y < size - 1; y += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      const i = y * size + x;
      laplacian.push(gray[i - 1] + gray[i + 1] + gray[i - size] + gray[i + size] - 4 * gray[i]);
    }
  }
  const mean = laplacian.reduce((a, b) => a + b, 0) / laplacian.length;
  const sharpness = laplacian.reduce((a, b) => a + (b - mean) ** 2, 0) / laplacian.length;
  return [sum / gray.length, sharpness];
}

/**
 * Compare the new face photos with every enrolled member.
 * Returns { matches: [{ member_id, name, distance, level }], offline }.
 * level is 'likely_same' (the camera may mistake one for the other) or
 * 'similar'. excludeMemberId skips the member being edited.
 */
export async function findLookAlikes(photos, excludeMemberId = null) {
  const controller = new AbortController();
  // Encoding the photos takes a few seconds on the gym laptop.
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await aiEngineFetch('/check_enrollment_duplicates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: photos, exclude_member_id: excludeMemberId }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Duplicate check failed (${response.status})`);
    const result = await response.json();
    return { matches: result.matches || [], offline: false };
  } catch {
    return { matches: [], offline: true };
  } finally {
    clearTimeout(timer);
  }
}
