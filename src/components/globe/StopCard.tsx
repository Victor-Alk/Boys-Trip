import { useState } from 'react';
import type { Destination, ImageCredit } from '../../types/destination';
import { Photo } from '../ui/Photo';
import { tagLabel } from '../../lib/labels';
import { DEFAULT_LEG_COLOR, LEG_COLOR } from './routeStyle';

interface Props {
  d: Destination;
  credits: Map<string, ImageCredit>;
  stopId: string;
  onSelectStop: (stopId: string) => void;
  onClose: () => void;
  onOpenJourney: () => void;
}

const MODE_LABEL: Record<string, string> = {
  drive: 'By car',
  '4x4': 'By 4×4',
  'hired-driver': 'With a hired driver',
  rail: 'By train',
  bus: 'By bus',
  flight: 'By plane',
  boat: 'By boat',
  trek: 'On foot (trek)',
  bicycle: 'By bicycle',
  walk: 'On foot',
};

/** A stop of the journey drawn on the globe: what the place is, its photographs, and how the group gets there. */
export function StopCard({ d, credits, stopId, onSelectStop, onClose, onOpenJourney }: Props) {
  const stops = d.route.stops;
  const index = stops.findIndex((s) => s.id === stopId);
  const stop = stops[index];
  const [photoIndex, setPhotoIndex] = useState(0);
  if (!stop) return null;
  const photos = stop.imageIds.map((id) => credits.get(id)).filter(Boolean) as ImageCredit[];
  const photo = photos[Math.min(photoIndex, photos.length - 1)];
  const arrival = d.route.legs.find((l) => l.to === stop.id);
  const prev = stops[index - 1];
  const next = stops[index + 1];

  return (
    <section
      aria-label={`Stop ${index + 1} of ${stops.length}: ${stop.name}`}
      className="fade-in absolute inset-x-3 bottom-14 z-30 flex max-h-[62%] flex-col overflow-hidden rounded-sm border border-white/15 bg-midnight-900/95 text-xs text-ivory shadow-2xl backdrop-blur sm:max-h-[56%] lg:left-auto lg:max-h-[calc(100%-9rem)] lg:w-[23rem]"
    >
      <div className="flex items-start justify-between gap-2 px-3 pt-3">
        <div className="min-w-0">
          <p className="eyebrow text-[0.6rem] text-sand-400">
            Stop {index + 1} of {stops.length} · {tagLabel(stop.kind)}
            {stop.days.length > 0 && ` · Day${stop.days.length > 1 ? 's' : ''} ${stop.days.join(', ')}`}
          </p>
          <h3 className="mt-0.5 font-display text-base font-semibold leading-snug">{stop.name}</h3>
        </div>
        <button type="button" className="-mr-1 -mt-1 shrink-0 rounded-sm px-2 py-1 text-base text-ivory/70 hover:bg-white/10" aria-label="Close stop details" onClick={onClose}>
          ✕
        </button>
      </div>

      {/* Phones: photo above the text. Tablets and narrow windows: side by side. Desktop card: stacked. */}
      <div className={`min-h-0 flex-1 overflow-y-auto px-3 pb-3 ${photo ? 'sm:grid sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-3 lg:block' : ''}`}>
        {photo && (
          <div className="mt-2">
            <Photo key={photo.id} credit={photo} aspect="16 / 9" sizes="(min-width: 1024px) 23rem, (min-width: 640px) 15rem, 100vw" className="max-h-28 rounded-sm sm:max-h-none" />
            {photo.caption && <p className="mt-1 hidden text-[0.68rem] leading-snug text-ivory/60 sm:block">{photo.caption}</p>}
            {photos.length > 1 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Photographs of this stop">
                {photos.map((c, i) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`Photograph ${i + 1} of ${photos.length}`}
                    aria-pressed={c === photo}
                    onClick={() => setPhotoIndex(i)}
                    className={`h-10 w-14 overflow-hidden rounded-sm border ${c === photo ? 'border-sand-400' : 'border-white/15 opacity-70 hover:opacity-100'}`}
                  >
                    <Photo credit={c} aspect="7 / 5" sizes="3.5rem" showCredit={false} className="h-full w-full" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="min-w-0">
        {arrival && (
          <p className="mt-2 flex items-center gap-1.5 text-[0.7rem] text-ivory/65">
            <span aria-hidden className="inline-block h-0.5 w-4 rounded-full" style={{ background: LEG_COLOR[arrival.mode] ?? DEFAULT_LEG_COLOR }} />
            Getting here: {MODE_LABEL[arrival.mode] ?? tagLabel(arrival.mode)}
            {arrival.durationText && ` · ${arrival.durationText}`}
          </p>
        )}
        <p className="mt-2 text-[0.8rem] leading-relaxed text-ivory/90">{stop.description}</p>
        {stop.activities.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-ivory/75">
            {stop.activities.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        )}
        {stop.accommodation && (
          <p className="mt-2 text-ivory/70">
            <span className="font-semibold text-ivory/85">Sleeping: </span>
            {stop.accommodation}
          </p>
        )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 border-t border-white/10 px-3 py-2">
        <button
          type="button"
          className="rounded-sm border border-white/15 px-2 py-1 font-semibold text-ivory/85 hover:bg-white/10 disabled:opacity-30"
          disabled={!prev}
          onClick={() => prev && onSelectStop(prev.id)}
          aria-label={prev ? `Previous stop: ${prev.name}` : 'No previous stop'}
        >
          ← Prev
        </button>
        <button
          type="button"
          className="rounded-sm border border-white/15 px-2 py-1 font-semibold text-ivory/85 hover:bg-white/10 disabled:opacity-30"
          disabled={!next}
          onClick={() => next && onSelectStop(next.id)}
          aria-label={next ? `Next stop: ${next.name}` : 'No next stop'}
        >
          Next →
        </button>
        <button type="button" className="ml-auto rounded-sm bg-sand-400 px-2.5 py-1 font-semibold text-midnight-900" onClick={onOpenJourney}>
          Day-by-day journey →
        </button>
      </div>
    </section>
  );
}
