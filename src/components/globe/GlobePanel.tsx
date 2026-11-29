import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DestinationSummary } from '../../types/summary';
import { SecurityBadge, SecurityGlyph } from '../ui/Badges';
import { formatEUR } from '../../lib/budget';
import { bestTimingLabel, tagLabel } from '../../lib/labels';
import { DestinationPicker } from './DestinationPicker';
import { useSession } from '../../state/session';
import { useEvaluations } from '../../state/evaluations';
import { loadDestination, loadImageCredits } from '../../lib/data';
import type { Destination, ImageCredit } from '../../types/destination';
import type { GlobeRoute } from './GlobeView';
import { StopCard } from './StopCard';
import { DEFAULT_LEG_COLOR, LEG_COLOR } from './routeStyle';

const GlobeView = lazy(() => import('./GlobeView'));

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Phones and tablets: no hover, so a tapped marker shows a preview card instead of jumping straight to its slides. */
function isTouchOnly(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches;
}

/** Below the desktop layout the stop card spans the width of the globe and covers its lower part. */
function useNarrow(): boolean {
  const query = '(max-width: 1023px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

class GlobeBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.warn('Globe failed to render; using the destination list instead.', err);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

interface Props {
  destinations: DestinationSummary[];
  visibleIds: Set<string>;
  selectedId: string | null;
  /** Open a destination (optionally on a given slide). */
  onSelect: (id: string, slide?: 1 | 2 | 3) => void;
  totalFor: (s: DestinationSummary) => number;
  /** Extra controls shown under the search box (trip categories). */
  overlay?: ReactNode;
}

export function GlobePanel({ destinations, visibleIds, selectedId, onSelect, totalFor, overlay }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [glOk] = useState(() => (typeof document !== 'undefined' ? webglAvailable() : false));
  const [touch] = useState(isTouchOnly);
  const narrow = useNarrow();
  const filtered = visibleIds.size !== destinations.length;
  const highlight = useMemo(() => (filtered ? visibleIds : null), [filtered, visibleIds]);

  // The journey of the destination being looked at (selected, or previewed on a phone) is drawn on the globe.
  const activeId = preview ?? selectedId;
  const [loaded, setLoaded] = useState<{ id: string; d: Destination; credits: Map<string, ImageCredit> } | null>(null);
  const [stopSel, setStopSel] = useState<{ id: string; stop: string } | null>(null);
  useEffect(() => {
    if (!activeId || !glOk) return;
    let alive = true;
    Promise.all([loadDestination(activeId), loadImageCredits(activeId)])
      .then(([d, credits]) => alive && setLoaded({ id: activeId, d, credits }))
      .catch((err) => console.warn('Could not load the journey for the globe', err));
    return () => {
      alive = false;
    };
  }, [activeId, glOk]);
  const journey = loaded && loaded.id === activeId ? loaded : null;

  // Desktop: hovering a marker previews that trip's whole route (after a short pause, so sweeping the
  // mouse across the globe doesn't load every journey).
  const hoverId = hover?.id ?? null;
  const [hoverLoaded, setHoverLoaded] = useState<{ id: string; d: Destination } | null>(null);
  useEffect(() => {
    if (!hoverId || hoverId === activeId || !glOk) return;
    let alive = true;
    const t = window.setTimeout(() => {
      loadDestination(hoverId)
        .then((d) => alive && setHoverLoaded({ id: hoverId, d }))
        .catch(() => {});
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [hoverId, activeId, glOk]);
  const hoverRoute = useMemo<GlobeRoute | null>(
    () => (hoverLoaded && hoverLoaded.id === hoverId && hoverId !== activeId ? { id: hoverLoaded.id, stops: hoverLoaded.d.route.stops, legs: hoverLoaded.d.route.legs } : null),
    [hoverLoaded, hoverId, activeId],
  );
  const route = useMemo<GlobeRoute | null>(() => (journey ? { id: journey.id, stops: journey.d.route.stops, legs: journey.d.route.legs } : null), [journey]);
  const stopId = stopSel && stopSel.id === activeId ? stopSel.stop : null;
  const selectStop = (id: string | null) => {
    setHover(null);
    setStopSel(id && activeId ? { id: activeId, stop: id } : null);
  };
  const focusJourney = (touch && !!preview) || (!!stopId && (narrow || touch));
  const legModes = useMemo(() => {
    const modes = new Set((route?.legs ?? []).map((l) => (l.mode === 'flight' ? 'flight' : l.mode === 'boat' ? 'boat' : l.mode === 'trek' || l.mode === 'walk' ? 'foot' : 'ground')));
    return (['ground', 'flight', 'boat', 'foot'] as const).filter((m) => modes.has(m));
  }, [route]);

  // Escape closes the stop card first.
  useEffect(() => {
    if (!stopId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setStopSel(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [stopId]);

  // Full-screen globe (phones): lock the page behind it and close with Escape.
  useEffect(() => {
    if (!expanded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setExpanded(false);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  const open = (id: string, slide?: 1 | 2 | 3) => {
    setPreview(null);
    setExpanded(false);
    setStopSel(null);
    onSelect(id, slide);
  };
  const onMarker = (id: string) => {
    if (touch) {
      setHover(null);
      setLegendOpen(false);
      setPreview(id);
    } else open(id);
  };
  const onHover = (id: string | null, rect: DOMRect | null) => {
    if (touch) return;
    if (!id || !rect || !panelRef.current) return setHover(null);
    const p = panelRef.current.getBoundingClientRect();
    setHover({ id, x: rect.left - p.left + rect.width / 2, y: rect.top - p.top });
  };
  const hovered = hover ? destinations.find((d) => d.id === hover.id) : null;
  const previewed = preview ? destinations.find((d) => d.id === preview) : null;

  const fallback = (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-ivory/80">
      <p className="font-display text-xl text-ivory">The 3D globe is unavailable on this device</p>
      <p className="max-w-sm text-sm">WebGL could not start. Every destination remains available through the search above and the comparison table below.</p>
    </div>
  );

  return (
    <div
      ref={panelRef}
      className={`${expanded ? 'fixed inset-0 z-50 h-[100svh]' : 'relative h-full min-h-[22rem]'} overflow-hidden bg-midnight-950 text-ivory`}
      aria-label={`Interactive globe of the ${destinations.length} expeditions`}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_45%,rgba(52,80,111,0.55),rgba(8,17,29,0)_62%)]" />
      {glOk ? (
        <GlobeBoundary fallback={fallback}>
          <Suspense fallback={<div className="absolute inset-0 grid place-items-center text-sm text-ivory/60">Loading the globe…</div>}>
            <GlobeView
              destinations={destinations}
              selectedId={preview ?? selectedId}
              highlightedIds={highlight}
              onSelect={onMarker}
              onHover={onHover}
              satellite={satellite}
              resetSignal={resetSignal}
              route={route}
              hoverRoute={hoverRoute}
              activeStopId={stopId}
              onStopSelect={selectStop}
              compact={touch}
              stopCardBelow={touch || narrow || expanded}
            />
          </Suspense>
        </GlobeBoundary>
      ) : (
        fallback
      )}

      {/* Fade behind the search and chips so markers passing underneath don't clutter them.
          Phones: hidden while a preview or stop card is open, so the journey stays visible above the card. */}
      <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-32 bg-gradient-to-b from-midnight-950/85 via-midnight-950/45 to-transparent ${focusJourney ? 'hidden' : ''}`} />
      <div className={`absolute inset-x-3 top-3 z-20 flex-col items-start gap-2 ${focusJourney ? 'hidden' : 'flex'}`}>
        <DestinationPicker destinations={destinations} selectedId={selectedId} onSelect={open} />
        {overlay && <div className="max-w-full">{overlay}</div>}
      </div>

      {/* Bottom bar. Desktop: legend panel + buttons. Phones: a legend toggle and compact buttons. */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex items-end justify-between gap-2">
        <div className="pointer-events-auto flex flex-col items-start gap-1.5">
          <div id="globe-legend" className={`${legendOpen ? 'flex' : 'hidden'} flex-col gap-1.5 rounded-sm bg-midnight-950/80 px-3 py-2 text-[0.68rem] text-ivory/75 backdrop-blur-sm lg:flex`}>
            <span className="eyebrow text-[0.6rem] text-sand-400">Security</span>
            {(['eligible', 'conditional', 'excluded'] as const).map((s) => (
              <span key={s} className="flex items-center gap-1.5">
                <SecurityGlyph status={s} className={s === 'eligible' ? 'text-emerald-300' : s === 'conditional' ? 'text-amber-300' : 'text-red-300'} />
                {s === 'eligible' ? 'Eligible (circle)' : s === 'conditional' ? 'Conditional (diamond)' : 'Excluded (square)'}
              </span>
            ))}
            <span className="mt-0.5 text-ivory/55">€+ exceptional · €! over €2,500</span>
            {route && journey && (
              <>
                <span className="eyebrow mt-1 text-[0.6rem] text-sand-400">Journey · {journey.d.country}</span>
                {legModes.map((m) => (
                  <span key={m} className="flex items-center gap-1.5">
                    <span
                      aria-hidden
                      className="inline-block h-0.5 w-5 rounded-full"
                      style={
                        m === 'flight'
                          ? { backgroundImage: `repeating-linear-gradient(90deg, ${LEG_COLOR.flight} 0 4px, transparent 4px 7px)` }
                          : { background: m === 'boat' ? LEG_COLOR.boat : m === 'foot' ? LEG_COLOR.trek : DEFAULT_LEG_COLOR }
                      }
                    />
                    {m === 'ground' ? 'Road or rail' : m === 'flight' ? 'Flight' : m === 'boat' ? 'Boat' : 'On foot'}
                  </span>
                ))}
                <span className="text-ivory/55">{touch ? 'Tap' : 'Click'} a numbered stop for photos and details</span>
              </>
            )}
          </div>
          <button type="button" className="btn-ghost-dark bg-midnight-950/60 px-2.5 py-1.5 text-xs backdrop-blur-sm lg:hidden" aria-expanded={legendOpen} aria-controls="globe-legend" onClick={() => setLegendOpen((v) => !v)}>
            {legendOpen ? 'Hide legend' : 'Legend'}
          </button>
        </div>
        <div className="pointer-events-auto flex flex-wrap justify-end gap-1.5">
          {glOk && (
            <>
              <button type="button" className="btn-ghost-dark bg-midnight-950/60 px-2.5 py-1.5 text-xs backdrop-blur-sm" onClick={() => setSatellite((v) => !v)} aria-pressed={satellite} title="Satellite detail tiles: Sentinel-2 cloudless by EOX (free, loaded on demand)">
                {satellite ? 'Standard' : 'Satellite'}
                <span className="hidden sm:inline">{satellite ? ' globe' : ' detail'}</span>
              </button>
              <button type="button" className="btn-ghost-dark bg-midnight-950/60 px-2.5 py-1.5 text-xs backdrop-blur-sm" onClick={() => setResetSignal((n) => n + 1)}>
                Reset<span className="hidden sm:inline"> view</span>
              </button>
            </>
          )}
          <button
            type="button"
            className={`btn-ghost-dark bg-midnight-950/60 px-2.5 py-1.5 text-xs backdrop-blur-sm ${expanded ? '' : 'lg:hidden'}`}
            onClick={() => setExpanded((v) => !v)}
            aria-pressed={expanded}
          >
            {expanded ? '✕ Close' : '⤢ Full screen'}
          </button>
        </div>
      </div>
      {satellite && (
        <p className="absolute bottom-14 right-3 z-20 max-w-[16rem] text-right text-[0.6rem] text-ivory/55">
          Sentinel-2 cloudless — s2maps.eu by EOX IT Services GmbH (contains modified Copernicus Sentinel data)
        </p>
      )}

      {journey && stopId && (
        <StopCard
          key={`${journey.id}:${stopId}`}
          d={journey.d}
          credits={journey.credits}
          stopId={stopId}
          onSelectStop={(id) => selectStop(id)}
          onClose={() => setStopSel(null)}
          onOpenJourney={() => open(journey.id, 2)}
        />
      )}

      {/* Phones: a slim preview, so the journey drawn on the globe stays visible above it. */}
      {previewed && !stopId && (
        <div role="region" aria-label={`Preview: ${previewed.country}`} className="absolute inset-x-3 bottom-14 z-30 rounded-sm border border-white/15 bg-midnight-900/95 p-3 text-xs shadow-2xl backdrop-blur">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="eyebrow truncate text-[0.6rem] text-sand-400">
                {previewed.id} · {previewed.country} — {previewed.region}
              </p>
              <p className="mt-0.5 font-display text-[0.95rem] leading-snug text-ivory">{previewed.title.split('—').pop()?.trim()}</p>
            </div>
            <button type="button" className="-mr-1 -mt-1 rounded-sm px-2 py-1 text-base text-ivory/70 hover:bg-white/10" aria-label="Close preview" onClick={() => setPreview(null)}>
              ✕
            </button>
          </div>
          <p className="num mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-ivory/80">
            <span>{previewed.totalDays} days</span>
            <span aria-hidden className="text-ivory/30">·</span>
            <span className="font-semibold text-ivory">{formatEUR(totalFor(previewed))} pp</span>
            <span aria-hidden className="text-ivory/30">·</span>
            <span>{bestTimingLabel(previewed.februaryRating, previewed.marchRating, previewed.preferredMonth)}</span>
            <SecurityBadge status={previewed.securityStatus} dark />
          </p>
          {route && route.id === previewed.id && <p className="mt-1.5 text-[0.7rem] text-ivory/60">Tap a numbered stop on the globe to see the place and its photos.</p>}
          <button type="button" className="mt-2.5 w-full rounded-sm bg-sand-400 px-3 py-2 text-sm font-semibold text-midnight-900" onClick={() => open(previewed.id)}>
            Open this expedition →
          </button>
        </div>
      )}

      {/* Hover card: docked in the bottom-right corner so it doesn't cover the route being previewed
          (next to the marker instead while a stop card occupies that corner). */}
      {hovered && hover && (
        <div
          role="tooltip"
          className={`pointer-events-none absolute z-30 w-72 rounded-sm border border-white/15 bg-midnight-900/95 p-3 text-xs shadow-2xl backdrop-blur ${stopId ? '-translate-x-1/2 -translate-y-full' : 'bottom-14 right-3'}`}
          style={stopId ? { left: Math.min(Math.max(hover.x, 150), (panelRef.current?.clientWidth ?? 600) - 150), top: Math.max(hover.y - 10, 150) } : undefined}
        >
          <DestinationFacts d={hovered} total={totalFor(hovered)} />
          {hoverRoute && hoverRoute.id === hovered.id && <p className="mt-2 text-[0.68rem] text-ivory/55">Its route is drawn on the globe. Click the marker to open it.</p>}
        </div>
      )}
    </div>
  );
}

/** Key facts of one destination: shared by the desktop hover tooltip and the touch preview card. */
function DestinationFacts({ d, total }: { d: DestinationSummary; total: number }) {
  const { session } = useSession();
  const { novelty, completion } = useEvaluations();
  return (
    <div className="min-w-0 flex-1">
      <p className="eyebrow text-[0.6rem] text-sand-400">
        {d.id} · {d.country} — {d.region}
      </p>
      <p className="mt-1 font-display text-[0.95rem] leading-snug text-ivory">{d.title.split('—').pop()?.trim()}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-ivory/80">
        <dt className="text-ivory/50">Duration</dt>
        <dd className="num">{d.totalDays} days</dd>
        <dt className="text-ivory/50">Best timing</dt>
        <dd>{bestTimingLabel(d.februaryRating, d.marchRating, d.preferredMonth)}</dd>
        <dt className="text-ivory/50">Total pp</dt>
        <dd className="num font-semibold text-ivory">{formatEUR(total)}</dd>
        <dt className="text-ivory/50">Style</dt>
        <dd>{tagLabel(d.travelStylePrimary)}</dd>
        <dt className="text-ivory/50">Novelty</dt>
        <dd>{session ? (novelty?.[d.id] ? (novelty[d.id].newToAll ? 'New to all four' : `${4 - novelty[d.id].visitedCount}/4 new`) : '—') : 'Sign in'}</dd>
        <dt className="text-ivory/50">Evaluations</dt>
        <dd className="num">{session && completion ? `${completion.perDestination[d.id] ?? 0}/4` : 'Sign in'}</dd>
      </dl>
      <div className="mt-2">
        <SecurityBadge status={d.securityStatus} dark />
      </div>
    </div>
  );
}
