/** A light tint of a color for a date block (month above, day number below). Matches ColorTile. */
export function tintStyle(color = 'var(--ui-line-strong)') {
  return {
    background: `color-mix(in srgb, ${color} 14%, var(--ui-panel))`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 22%, transparent)`,
  };
}
