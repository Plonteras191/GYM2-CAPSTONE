import { aiEngineFetch } from '../../utils/aiEngine';

// Enrollment photos are no longer quality-checked: every photo is kept.
// Only the look-alike check below runs, once all photos are taken.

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
