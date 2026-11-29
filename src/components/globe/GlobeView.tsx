/**
 * Interactive 3D globe (react-globe.gl / Three.js). Loaded lazily; if WebGL is unavailable the
 * Explore page falls back to the searchable destination list, which is always present anyway.
 *
 * Markers are HTML elements so they are keyboard focusable, screen-reader labelled and can encode
 * security status by SHAPE (circle / diamond / square) as well as colour.
 *
 * When a destination is selected, its journey is drawn on the globe: numbered stops (HTML buttons)
 * joined by schematic legs (arcs, styled by transport mode; flights dashed and raised).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Globe, { type GlobeMethods } from 'react-globe.gl';
import { feature } from 'topojson-client';
import type { FeatureCollection } from 'geojson';
import type { DestinationSummary } from '../../types/summary';
import type { Destination } from '../../types/destination';
import { DEFAULT_LEG_COLOR, LEG_COLOR, STOP_GLYPH } from './routeStyle';
import { assetUrl } from '../../lib/data';
import { budgetTier } from '../../lib/budget';

/** The selected destination's journey, drawn on the globe. */
export interface GlobeRoute {
  id: string;
  stops: Destination['route']['stops'];
  legs: Destination['route']['legs'];
}

export interface GlobeViewProps {
  destinations: DestinationSummary[];
  selectedId: string | null;
  highlightedIds: Set<string> | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null, anchor: DOMRect | null) => void;
  satellite: boolean;
  resetSignal: number;
  route: GlobeRoute | null;
  /** Desktop: the route of the marker under the mouse, drawn as a preview (no camera move, not clickable). */
  hoverRoute: GlobeRoute | null;
  activeStopId: string | null;
  onStopSelect: (stopId: string | null) => void;
  /** Phones: a preview card covers the lower part of the globe, so routes are framed higher up. */
  compact: boolean;
  /** The stop card sits over the lower part of the globe (phones and narrow windows), so the open stop is shown above it. */
  stopCardBelow: boolean;
}

const RAD = Math.PI / 180;
/** Great-circle distance in degrees. */
function angularDistance(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const p1 = aLat * RAD;
  const p2 = bLat * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(((bLng - aLng) * RAD) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(h)))) / RAD;
}

/** Centre (mean of unit vectors) and radius in degrees of a set of stops. */
function routeExtent(stops: { lat: number; lng: number }[]) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const s of stops) {
    x += Math.cos(s.lat * RAD) * Math.cos(s.lng * RAD);
    y += Math.cos(s.lat * RAD) * Math.sin(s.lng * RAD);
    z += Math.sin(s.lat * RAD);
  }
  const lat = Math.atan2(z, Math.hypot(x, y)) / RAD;
  const lng = Math.atan2(y, x) / RAD;
  const radius = Math.max(0.5, ...stops.map((s) => angularDistance(lat, lng, s.lat, s.lng)));
  return { lat, lng, radius };
}

/** Roughly half the visible height of the globe, in degrees, at a given camera altitude (50° field of view). */
const halfView = (altitude: number) => 27 * altitude;

/**
 * Camera position that frames a whole route: the route's radius fills about 60% of the smaller half-dimension
 * of the canvas. On phones a card covers the lower half, so the view pulls back and the route sits higher.
 */
function routeView(stops: { lat: number; lng: number }[], compact: boolean, aspect: number) {
  const { lat, lng, radius } = routeExtent(stops);
  let altitude = radius / (16 * Math.min(1, aspect)) + 0.05;
  if (compact) altitude *= 1.4;
  altitude = Math.min(2.4, Math.max(0.19, altitude));
  return { lat: Math.max(-80, lat - (compact ? halfView(altitude) * 0.4 : 0)), lng, altitude };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

interface StopDatum {
  kind: 'stop';
  preview: boolean;
  key: string;
  stopId: string;
  name: string;
  glyph: string;
  index: number;
  lat: number;
  lng: number;
}
interface ArcDatum {
  key: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  mode: string;
  /** Leg length in radians. */
  length: number;
}

const HOME_VIEW = { lat: 18, lng: 38, altitude: 2.35 };
const SAT_URL = (x: number, y: number, l: number) =>
  `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${l}/${y}/${x}.jpg`;

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export default function GlobeView({ destinations, selectedId, highlightedIds, onSelect, onHover, satellite, resetSignal, route, hoverRoute, activeStopId, onStopSelect, compact, stopCardBelow }: GlobeViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const [size, setSize] = useState({ w: 600, h: 600 });
  const [countries, setCountries] = useState<object[]>([]);
  const [zoomedIn, setZoomedIn] = useState(false);
  // Camera altitude in steps of 30%, so route lines keep about the same on-screen width at every zoom.
  const [altStep, setAltStep] = useState(() => Math.round(Math.log(HOME_VIEW.altitude) / Math.log(1.3)));
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const destsRef = useRef(destinations);
  destsRef.current = destinations;
  const onSelectRef = useRef(onSelect);
  const onHoverRef = useRef(onHover);
  onSelectRef.current = onSelect;
  onHoverRef.current = onHover;
  const onStopRef = useRef(onStopSelect);
  onStopRef.current = onStopSelect;
  const routeRef = useRef(route);
  routeRef.current = route;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const cardBelowRef = useRef(stopCardBelow);
  cardBelowRef.current = stopCardBelow;
  const aspectRef = useRef(1);
  aspectRef.current = size.w / size.h;

  // Responsive canvas size.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ w: Math.max(200, Math.round(width)), h: Math.max(240, Math.round(height)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Country outlines (Natural Earth 1:110m via world-atlas, public domain), loaded lazily.
  useEffect(() => {
    let alive = true;
    import('world-atlas/countries-110m.json').then((m) => {
      const topo = (m.default ?? m) as unknown as Parameters<typeof feature>[0];
      const fc = feature(topo, (topo as unknown as { objects: { countries: never } }).objects.countries) as unknown as FeatureCollection;
      if (alive) setCountries(fc.features);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Pause rendering when the globe is off-screen or the tab is hidden.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let visible = true;
    const apply = () => {
      const g = globeRef.current;
      if (!g) return;
      if (visible && document.visibilityState === 'visible') g.resumeAnimation();
      else g.pauseAnimation();
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      apply();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', apply);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', apply);
    };
  }, []);

  const onReady = useCallback(() => {
    const g = globeRef.current;
    if (!g) return;
    g.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const controls = g.controls() as unknown as { autoRotate: boolean; autoRotateSpeed: number; minDistance: number; maxDistance: number; enableDamping: boolean; addEventListener: (t: string, f: () => void) => void };
    controls.minDistance = 118; // ≈ altitude 0.18: close enough to separate the stops of compact journeys
    controls.maxDistance = 520;
    controls.enableDamping = true;
    controls.autoRotate = !prefersReducedMotion() && !selectedRef.current;
    controls.autoRotateSpeed = 0.35;
    controls.addEventListener('start', () => {
      controls.autoRotate = false;
    });
    const sel = destsRef.current.find((x) => x.id === selectedRef.current);
    const r = routeRef.current;
    g.pointOfView(
      r && r.id === selectedRef.current ? routeView(r.stops, compactRef.current, aspectRef.current) : sel ? { lat: sel.coordinates.lat - 4, lng: sel.coordinates.lng, altitude: 1.45 } : HOME_VIEW,
      0,
    );
  }, []);

  // Centre on the selected destination, then frame its whole journey once the route has loaded.
  const routeId = route?.id ?? null;
  useEffect(() => {
    const g = globeRef.current;
    if (!g || !selectedId) return;
    const d = destinations.find((x) => x.id === selectedId);
    if (!d) return;
    const controls = g.controls() as unknown as { autoRotate: boolean };
    controls.autoRotate = false;
    const r = routeRef.current;
    if (r && r.id === selectedId) {
      g.pointOfView(routeView(r.stops, compactRef.current, aspectRef.current), prefersReducedMotion() ? 0 : 1200);
      return;
    }
    const alt = Math.min(g.pointOfView().altitude, 1.45);
    g.pointOfView({ lat: d.coordinates.lat - 4, lng: d.coordinates.lng, altitude: Math.max(alt, 0.9) }, prefersReducedMotion() ? 0 : 1200);
  }, [selectedId, destinations, routeId]);

  // Follow the stop whose card is open (keeping it above the card on phones).
  useEffect(() => {
    const g = globeRef.current;
    const s = activeStopId ? routeRef.current?.stops.find((x) => x.id === activeStopId) : null;
    if (!g || !s) return;
    const altitude = g.pointOfView().altitude;
    g.pointOfView({ lat: s.lat - (cardBelowRef.current ? halfView(altitude) * 0.6 : 0), lng: s.lng, altitude }, prefersReducedMotion() ? 0 : 700);
  }, [activeStopId]);

  useEffect(() => {
    if (resetSignal === 0) return;
    globeRef.current?.pointOfView(HOME_VIEW, prefersReducedMotion() ? 0 : 1000);
  }, [resetSignal]);

  // Marker DOM elements are created once per destination and restyled in place.
  const elements = useRef(new Map<string, HTMLElement>());
  const makeMarker = useCallback((obj: object) => {
    if ((obj as StopDatum).kind === 'stop') {
      const s = obj as StopDatum;
      const known = elements.current.get(s.key);
      if (known) return known;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = s.preview ? 'ge-gstop is-preview' : 'ge-gstop';
      el.dataset.stop = s.stopId;
      if (s.preview) {
        // A hover preview: decorative, and never under the mouse (it would steal the marker's hover).
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = '<span class="ge-stop-num"></span>';
        el.style.pointerEvents = 'none';
        el.tabIndex = -1;
        elements.current.set(s.key, el);
        return el;
      }
      el.setAttribute('aria-label', `Stop ${s.index + 1}: ${s.name}`);
      el.innerHTML = `<span class="ge-stop-num">${s.glyph}</span><span class="ge-stop-name">${escapeHtml(s.name)}</span>`;
      el.style.pointerEvents = 'auto';
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onStopRef.current(s.stopId);
      });
      elements.current.set(s.key, el);
      return el;
    }
    const d = obj as DestinationSummary;
    const existing = elements.current.get(d.id);
    if (existing) return existing;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `ge-marker ge-${d.securityStatus} ge-budget-${budgetTier(d.budgetStatus)}`;
    el.dataset.id = d.id;
    el.setAttribute('aria-label', `${d.country}${d.region ? ` — ${d.region}` : ''}: ${d.title}. Security ${d.securityStatus}.`);
    el.innerHTML = `<span class="ge-pin"><span class="ge-num">${d.id.slice(1)}</span></span><span class="ge-label">${d.country}${
      budgetTier(d.budgetStatus) !== 'preferred' ? `<em>${budgetTier(d.budgetStatus) === 'exceptional' ? '€+' : '€!'}</em>` : ''
    }</span>`;
    el.style.pointerEvents = 'auto';
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onSelectRef.current(d.id);
    });
    el.addEventListener('pointerenter', () => {
      // Stop the idle rotation, or the marker (and its route preview) would drift out from under the mouse.
      const g = globeRef.current;
      if (g) (g.controls() as unknown as { autoRotate: boolean }).autoRotate = false;
      onHoverRef.current(d.id, el.getBoundingClientRect());
    });
    el.addEventListener('pointerleave', () => onHoverRef.current(null, null));
    el.addEventListener('focus', () => onHoverRef.current(d.id, el.getBoundingClientRect()));
    el.addEventListener('blur', () => onHoverRef.current(null, null));
    elements.current.set(d.id, el);
    return el;
  }, []);

  useEffect(() => {
    for (const [key, el] of elements.current) {
      if (el.classList.contains('is-preview')) continue;
      if (el.classList.contains('ge-gstop')) {
        const active = !!route && key === `${route.id}:${activeStopId}`;
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-pressed', String(active));
        continue;
      }
      const id = key;
      // While a journey is shown, its own marker steps back (and lets clicks through to the stops under it).
      const hasRoute = id === selectedId && route?.id === id;
      el.classList.toggle('is-selected', id === selectedId);
      el.classList.toggle('marker-pulse', id === selectedId && !hasRoute);
      el.classList.toggle('has-route', hasRoute);
      el.classList.toggle('is-muted', !!(route || hoverRoute) && id !== route?.id && id !== hoverRoute?.id);
      el.classList.toggle('is-dimmed', !!highlightedIds && !highlightedIds.has(id));
      el.setAttribute('aria-pressed', String(id === selectedId));
      if (el.style.opacity !== '0') {
        el.style.pointerEvents = hasRoute ? 'none' : 'auto';
        el.tabIndex = hasRoute ? -1 : 0;
      }
    }
  });

  const visibility = useCallback((el: HTMLElement, isVisible: boolean) => {
    const inert = el.classList.contains('has-route') || el.classList.contains('is-preview');
    el.style.opacity = isVisible ? '' : '0';
    el.style.pointerEvents = isVisible && !inert ? 'auto' : 'none';
    el.tabIndex = isVisible && !inert ? 0 : -1;
  }, []);

  const markers = useMemo(() => destinations.map((d) => ({ ...d, lat: d.coordinates.lat, lng: d.coordinates.lng })), [destinations]);

  const stopData = useMemo<StopDatum[]>(() => {
    const out: StopDatum[] = [];
    const add = (r: GlobeRoute, preview: boolean) =>
      r.stops.forEach((s, i) =>
        out.push({ kind: 'stop', preview, key: `${preview ? 'p:' : ''}${r.id}:${s.id}`, stopId: s.id, name: s.name, glyph: STOP_GLYPH[s.kind] ?? String(i + 1), index: i, lat: s.lat, lng: s.lng }),
      );
    if (route) add(route, false);
    if (hoverRoute && hoverRoute.id !== route?.id) add(hoverRoute, true);
    return out;
  }, [route, hoverRoute]);
  const htmlData = useMemo<object[]>(() => (stopData.length ? [...markers, ...stopData] : markers), [markers, stopData]);

  const arcs = useMemo<ArcDatum[]>(() => {
    const legsOf = (r: GlobeRoute, prefix: string) => {
      const byId = new Map(r.stops.map((s) => [s.id, s]));
      return r.legs.flatMap((l, i) => {
        const a = byId.get(l.from);
        const b = byId.get(l.to);
        if (!a || !b) return [];
        return [{ key: `${prefix}${r.id}-${i}`, startLat: a.lat, startLng: a.lng, endLat: b.lat, endLng: b.lng, mode: l.mode, length: angularDistance(a.lat, a.lng, b.lat, b.lng) * RAD }];
      });
    };
    return [...(route ? legsOf(route, '') : []), ...(hoverRoute && hoverRoute.id !== route?.id ? legsOf(hoverRoute, 'p:') : [])];
  }, [route, hoverRoute]);
  // Line width in degrees of arc: proportional to the camera altitude, i.e. roughly constant on screen (≈ 2–3 px).
  const stroke = Math.min(0.5, Math.max(0.025, 1.3 ** altStep / 6));

  return (
    <div ref={wrapRef} className={`ge-globe absolute inset-0 isolate z-0 ${zoomedIn ? 'ge-zoomed' : ''}`}>
      <Globe
        ref={globeRef}
        width={size.w}
        height={size.h}
        backgroundColor="rgba(0,0,0,0)"
        globeImageUrl={satellite ? null : assetUrl('globe/earth-blue-marble.jpg')}
        bumpImageUrl={satellite ? null : assetUrl('globe/earth-topology.png')}
        globeTileEngineUrl={satellite ? SAT_URL : null}
        showAtmosphere
        atmosphereColor="#d6bd98"
        atmosphereAltitude={0.17}
        showGraticules
        polygonsData={countries}
        polygonCapColor={() => 'rgba(0,0,0,0)'}
        polygonSideColor={() => 'rgba(0,0,0,0)'}
        polygonStrokeColor={() => 'rgba(244,238,226,0.30)'}
        polygonAltitude={0.0035}
        polygonsTransitionDuration={0}
        arcsData={arcs}
        arcColor={(a: object) => LEG_COLOR[(a as ArcDatum).mode] ?? DEFAULT_LEG_COLOR}
        arcStartAltitude={0.006}
        arcEndAltitude={0.006}
        arcAltitude={(a: object) => {
          const { mode, length } = a as ArcDatum;
          return mode === 'flight' ? 0.008 + Math.min(0.25, length * 0.3) : 0.007 + length * 0.02;
        }}
        arcStroke={stroke}
        arcCurveResolution={48}
        arcDashLength={(a: object) => ((a as ArcDatum).mode === 'flight' ? 0.06 : 1)}
        arcDashGap={(a: object) => ((a as ArcDatum).mode === 'flight' ? 0.04 : 0)}
        arcDashAnimateTime={0}
        arcsTransitionDuration={prefersReducedMotion() ? 0 : 600}
        htmlElementsData={htmlData}
        htmlLat="lat"
        htmlLng="lng"
        htmlAltitude={0.012}
        htmlElement={makeMarker}
        htmlElementVisibilityModifier={visibility}
        htmlTransitionDuration={0}
        onGlobeReady={onReady}
        onGlobeClick={() => onStopRef.current(null)}
        onZoom={(pov) => {
          setZoomedIn(pov.altitude < 1.25);
          setAltStep(Math.round(Math.log(pov.altitude) / Math.log(1.3)));
        }}
        animateIn={!prefersReducedMotion()}
        rendererConfig={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      />
    </div>
  );
}
