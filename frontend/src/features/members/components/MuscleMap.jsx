import { BACK_SHAPES, FRONT_SHAPES } from '../muscleShapes';

const SIDES = [['front', FRONT_SHAPES], ['back', BACK_SHAPES]];

/** A body from the front and from the back, with the trained muscles in color. */
export default function MuscleMap({ shapes, labels, className = 'h-36' }) {
  const trained = new Set(shapes);

  return (
    <div role="img" aria-label={`Trains: ${labels.join(', ')}`} className={`flex shrink-0 gap-2 ${className}`}>
      {SIDES.map(([side, polygons]) => (
        <svg key={side} viewBox="0 0 100 220" aria-hidden="true" className="h-full w-auto">
          {polygons.map(([muscle, points], index) => (
            <polygon
              key={index}
              points={points}
              strokeWidth="0.8"
              className={`stroke-panel ${trained.has(muscle) ? 'fill-brand-gold-500 dark:fill-brand-gold' : 'fill-line dark:fill-line-strong/60'}`}
            />
          ))}
        </svg>
      ))}
    </div>
  );
}
