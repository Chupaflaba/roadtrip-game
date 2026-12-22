import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Car,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CornerUpLeft,
  CornerUpRight,
  Footprints,
  Fuel,
  HeartHandshake,
  Megaphone,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Star,
  Utensils,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type RoadTripController, mountRoadTripEngine } from '../game/engine';
import { CITY_NAME } from '../game/types';
import type { Biome, HudState, TimeOfDay, Weather } from '../game/types';
import { Minimap } from './Minimap';

const INITIAL_HUD: HudState = {
  distanceMiles: 0.08,
  speedMph: 0,
  integrity: 100,
  fuelPct: 100,
  isOutOfGas: false,
  isRefueling: false,
  isBroken: false,
  gameOver: false,
  routingToGas: false,
  gpsInstruction: 'Continue',
  gpsDistanceFt: 500,
  policeStatus: 'Clear',
  wantedStars: 0,
  biome: 'suburbs',
  distToCityMiles: 1.42,
  biomeProgressPct: 5,
  playerX: 0,
  playerZ: 0,
  playerHeading: Math.PI,
  waypoints: [],
  isOnFoot: false,
  nearCar: false,
  money: 1000,
  hungerPct: 100,
  hotbar: Array.from({ length: 10 }, () => ({ name: '', count: 0 })),
  equippedSlot: -1,
  worldSeed: 0,
};

export function RoadTripGame() {
  const [startLocation, setStartLocation] = useState<Biome>('suburbs');
  const [topSpeedCap, setTopSpeedCap] = useState(30);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('day');
  const [weather, setWeather] = useState<Weather>('clear');
  const [dockOpen, setDockOpen] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(() =>
    typeof window !== 'undefined'
      ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true,
  );
  const [hudState, setHudState] = useState<HudState>(INITIAL_HUD);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<RoadTripController | null>(null);

  // Mount Three.js engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = mountRoadTripEngine(
      canvas,
      {
        isPlaying,
        topSpeedCap,
        timeOfDay,
        weather,
        startLocation,
      },
      {
        onHudUpdate: (next) => setHudState(next),
        onContextLost: () => setContextLost(true),
        onContextRestored: () => setContextLost(false),
      },
    );
    controllerRef.current = ctrl;
    return () => {
      ctrl.dispose();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync live settings to engine
  useEffect(() => {
    controllerRef.current?.setPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    controllerRef.current?.setTopSpeedCap(topSpeedCap);
  }, [topSpeedCap]);

  useEffect(() => {
    controllerRef.current?.setTimeOfDay(timeOfDay);
  }, [timeOfDay]);

  useEffect(() => {
    controllerRef.current?.setWeather(weather);
  }, [weather]);

  useEffect(() => {
    controllerRef.current?.setMuted(muted);
  }, [muted]);

  // Respect prefers-reduced-motion changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setIsPlaying(!e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Keyboard controls (WASD / Arrow keys + H to toggle dock + Space to pause)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        e.preventDefault();
      }
      const inp = controllerRef.current?.input;
      if (inp) {
        if (k === 'w' || k === 'arrowup') inp.keyGas = true;
        if (k === 's' || k === 'arrowdown') inp.keyBrake = true;
        if (k === 'a' || k === 'arrowleft') inp.keyLeft = true;
        if (k === 'd' || k === 'arrowright') inp.keyRight = true;
        if (e.key === 'Shift') inp.keySprint = true;
      }
      if ((k === 'e' || k === 'f') && !e.repeat) {
        if (!controllerRef.current?.interactNearbyEvent()) {
          controllerRef.current?.toggleOnFoot();
        }
      }
      // Hotbar slots: 1-9, 0. Press once to equip, press again (or E) to drink
      if (/^[0-9]$/.test(k) && !e.repeat) {
        const slot = k === '0' ? 9 : parseInt(k, 10) - 1;
        controllerRef.current?.selectSlot(slot);
      }
      if (k === 'h') {
        setDockOpen((prev) => !prev);
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          if (controllerRef.current?.hasActiveCatEvent()) {
            controllerRef.current.interactNearbyEvent();
          } else if (!controllerRef.current?.jump()) {
            controllerRef.current?.setHorn(true);
          }
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.code === 'Space') {
        controllerRef.current?.setHorn(false);
        return;
      }
      const inp = controllerRef.current?.input;
      if (!inp) return;
      if (k === 'w' || k === 'arrowup') inp.keyGas = false;
      if (k === 's' || k === 'arrowdown') inp.keyBrake = false;
      if (k === 'a' || k === 'arrowleft') inp.keyLeft = false;
      if (k === 'd' || k === 'arrowright') inp.keyRight = false;
      if (e.key === 'Shift') inp.keySprint = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const handleStartLocationChange = (val: Biome) => {
    setStartLocation(val);
    controllerRef.current?.resetToBiome(val);
  };

  const handleReset = () => {
    controllerRef.current?.resetToBiome(startLocation);
  };

  const handleRouteToGas = () => {
    controllerRef.current?.routeToGas();
  };

  const setTouchInput = (key: 'gas' | 'brake' | 'left' | 'right', active: boolean) => {
    const inp = controllerRef.current?.input;
    if (inp) inp[key] = active;
  };

  const renderGpsIcon = () => {
    if (hudState.gpsInstruction.startsWith('Turn Left')) {
      return <CornerUpLeft className="w-4 h-4 text-sky-400 shrink-0" />;
    }
    if (hudState.gpsInstruction.startsWith('Turn Right')) {
      return <CornerUpRight className="w-4 h-4 text-sky-400 shrink-0" />;
    }
    return <ArrowUp className="w-4 h-4 text-sky-400 shrink-0" />;
  };

  const policeClass =
    hudState.policeStatus === 'Pursuit' || hudState.policeStatus === 'Arrested'
      ? 'text-rose-400'
      : hudState.policeStatus === 'Warning'
        ? 'text-amber-400'
        : 'text-slate-100';

  const fuelBarColor =
    hudState.fuelPct <= 15
      ? 'bg-rose-500'
      : hudState.isRefueling
        ? 'bg-emerald-500'
        : 'bg-amber-400';

  const hungerBarColor =
    hudState.hungerPct <= 15
      ? 'bg-rose-500'
      : hudState.hungerPct <= 35
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  return (
    <div className="relative w-full h-screen bg-[#0b0f17] text-slate-100 overflow-hidden select-none flex flex-col">
      {/* Full-viewport 3D driving canvas */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        <canvas
          ref={canvasRef}
          aria-label="3D open-world road trip driving simulation"
          className="block w-full h-full"
        />

        {contextLost && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/90 text-center p-6">
            <div className="max-w-sm rounded-xl border border-slate-700 bg-slate-900 p-5">
              <h2 className="text-base font-semibold text-white">Graphics context paused</h2>
              <p className="mt-1 text-sm text-slate-400">
                WebGL was interrupted by the browser. Reload the page or wait for it to restore.
              </p>
            </div>
          </div>
        )}

        {/* Top-left: GPS minimap & biome progress */}
        <div className="absolute top-3.5 left-3.5 z-10 flex items-start gap-2.5 pointer-events-none">
          <Minimap
            playerX={hudState.playerX}
            playerZ={hudState.playerZ}
            playerHeading={hudState.playerHeading}
            waypoints={hudState.waypoints}
            routingToGas={hudState.routingToGas}
          />
          <div className="flex flex-col gap-1.5">
            <div className="px-3 py-1.5 rounded-lg bg-slate-950/88 border border-slate-700/80 text-slate-50 flex items-center gap-2 shadow-lg">
              {renderGpsIcon()}
              <div className="flex flex-col leading-tight">
                <span className="text-[11px] text-slate-300 font-mono tabular-nums">
                  In {hudState.gpsDistanceFt} ft
                </span>
                <span className="text-xs font-semibold text-white whitespace-nowrap">
                  {hudState.gpsInstruction}
                </span>
              </div>
            </div>

            <div className="px-3 py-1.5 rounded-lg bg-slate-950/88 border border-slate-700/80 text-slate-100 flex flex-col gap-1 shadow-lg">
              <span className="text-xs font-medium tabular-nums whitespace-nowrap">
                {hudState.biome === 'city'
                  ? `${CITY_NAME} · Downtown`
                  : hudState.distToCityMiles < 0.05
                    ? `Entering ${CITY_NAME}…`
                    : `Suburbs · City in ${hudState.distToCityMiles.toFixed(2)} mi`}
              </span>
              <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-transform duration-150 ease-out origin-left"
                  style={{ transform: `scaleX(${hudState.biomeProgressPct / 100})` }}
                />
              </div>
            </div>

            {hudState.isOnFoot && (
              <div className="px-3 py-1 rounded-lg border text-xs font-medium whitespace-nowrap shadow-lg bg-slate-950/90 border-sky-400/70 text-sky-200">
                {hudState.nearCar
                  ? 'Press E to enter car'
                  : 'On foot · Shift to jog · Return to car'}
              </div>
            )}

            {(hudState.isBroken || hudState.isOutOfGas || hudState.isRefueling) && (
              <div
                className={`px-3 py-1 rounded-lg border text-xs font-medium whitespace-nowrap shadow-lg ${
                  hudState.isBroken || hudState.isOutOfGas
                    ? 'bg-rose-950/92 border-rose-500/80 text-rose-200'
                    : 'bg-emerald-950/92 border-emerald-500/80 text-emerald-200'
                }`}
              >
                {hudState.isBroken
                  ? 'Car broken — Engine dead'
                  : hudState.isOutOfGas
                    ? 'Out of gas — Engine stalled'
                    : `Pumping gas (${hudState.fuelPct}%)${hudState.refuelCost ? ` · $${hudState.refuelCost.toFixed(2)}` : ''}`}
              </div>
            )}
          </div>
        </div>

        {/* Top-center: Reward / event completion toast & police witness alerts */}
        {(hudState.eventToast || hudState.policeAlert) && (
          <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center gap-1.5">
            {hudState.policeAlert && (
              <div
                className={`px-4 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-2 shadow-xl whitespace-nowrap ${
                  hudState.wantedStars >= 2
                    ? 'bg-rose-950/94 border-rose-500/80 text-rose-100'
                    : 'bg-amber-950/94 border-amber-400/80 text-amber-100'
                }`}
              >
                <ShieldAlert
                  className={`w-4 h-4 shrink-0 ${
                    hudState.wantedStars >= 2 ? 'text-rose-300' : 'text-amber-300'
                  }`}
                />
                {hudState.policeAlert}
              </div>
            )}
            {hudState.eventToast && (
              <div className="px-4 py-1.5 rounded-lg bg-emerald-950/94 border border-emerald-400/80 text-emerald-100 text-xs font-semibold flex items-center gap-2 shadow-xl whitespace-nowrap">
                <HeartHandshake className="w-4 h-4 text-emerald-300 shrink-0" />
                {hudState.eventToast}
              </div>
            )}
          </div>
        )}

        {/* Top-right: Wanted stars (when active), cash, title & playback controls */}
        <div className="absolute top-3.5 right-3.5 z-10 flex items-center gap-2">
          {hudState.wantedStars > 0 && (
            <div
              aria-label={`Wanted level: ${hudState.wantedStars} of 3 stars`}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950/90 border shadow-lg pointer-events-none ${
                hudState.wantedStars >= 2
                  ? 'border-rose-500/70 animate-pulse'
                  : 'border-amber-400/70'
              }`}
            >
              {[1, 2, 3].map((star) => (
                <Star
                  key={star}
                  className={`w-3.5 h-3.5 ${
                    star <= hudState.wantedStars
                      ? hudState.wantedStars >= 3
                        ? 'text-rose-400 fill-rose-400'
                        : 'text-amber-400 fill-amber-400'
                      : 'text-slate-700'
                  }`}
                />
              ))}
            </div>
          )}
          <div
            aria-label={`Cash: $${hudState.money.toLocaleString()}`}
            className="flex items-center px-3 py-1.5 rounded-lg bg-slate-950/88 border border-emerald-500/45 text-xs font-bold font-mono tabular-nums text-emerald-300 shadow-lg pointer-events-none"
          >
            ${hudState.money.toLocaleString()}
          </div>
          <div className="hidden sm:flex items-center px-3 py-1.5 rounded-lg bg-slate-950/82 border border-slate-700/70 text-xs font-semibold tracking-tight text-slate-100 pointer-events-none">
            Road Trip 3D
          </div>
          <button
            type="button"
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            onClick={() => setMuted((m) => !m)}
            className="h-9 w-9 rounded-lg bg-slate-950/85 hover:bg-slate-800 border border-slate-700/80 text-slate-100 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            aria-label="Reset trip"
            onClick={handleReset}
            className="h-9 w-9 rounded-lg bg-slate-950/85 hover:bg-slate-800 border border-slate-700/80 text-slate-100 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
            onClick={() => setIsPlaying((p) => !p)}
            className="h-9 w-9 rounded-lg bg-slate-950/85 hover:bg-slate-800 border border-slate-700/80 text-slate-100 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
        </div>

        {/* Bottom-left: Touch steering controls */}
        <div className="absolute bottom-3.5 left-3.5 z-10 flex items-center gap-2">
          <button
            type="button"
            aria-label="Steer left"
            onPointerDown={() => setTouchInput('left', true)}
            onPointerUp={() => setTouchInput('left', false)}
            onPointerLeave={() => setTouchInput('left', false)}
            onPointerCancel={() => setTouchInput('left', false)}
            className="h-11 w-11 rounded-xl bg-slate-950/82 hover:bg-slate-800 active:bg-slate-700 border border-slate-700/80 text-white flex items-center justify-center transition-colors cursor-pointer touch-none"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            aria-label="Steer right"
            onPointerDown={() => setTouchInput('right', true)}
            onPointerUp={() => setTouchInput('right', false)}
            onPointerLeave={() => setTouchInput('right', false)}
            onPointerCancel={() => setTouchInput('right', false)}
            className="h-11 w-11 rounded-xl bg-slate-950/82 hover:bg-slate-800 active:bg-slate-700 border border-slate-700/80 text-white flex items-center justify-center transition-colors cursor-pointer touch-none"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Bottom-right: Exit/Enter car, horn & pedals */}
        <div className="absolute bottom-3.5 right-3.5 z-10 flex items-center gap-2">
          <button
            type="button"
            aria-label={hudState.isOnFoot ? 'Enter car (E)' : 'Exit car (E)'}
            title={hudState.isOnFoot ? 'Enter car (E)' : 'Exit car (E)'}
            disabled={hudState.isOnFoot && !hudState.nearCar}
            onClick={() => controllerRef.current?.toggleOnFoot()}
            className={`h-11 px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer touch-none whitespace-nowrap ${
              hudState.isOnFoot
                ? hudState.nearCar
                  ? 'bg-sky-400 hover:bg-sky-300 border-sky-300 text-slate-950'
                  : 'bg-slate-950/60 border-slate-800 text-slate-500 cursor-not-allowed'
                : 'bg-slate-950/82 hover:bg-slate-800 border-slate-700/80 text-slate-100'
            }`}
          >
            {hudState.isOnFoot ? (
              <>
                <Car className="w-4 h-4 shrink-0" />
                Enter car
              </>
            ) : (
              <>
                <Footprints className="w-4 h-4 shrink-0" />
                Exit car
              </>
            )}
          </button>
          {hudState.isOnFoot && (
            <button
              type="button"
              aria-label="Jump (Space)"
              title="Jump (Space)"
              onClick={() => controllerRef.current?.jump()}
              className="h-11 px-4 rounded-xl bg-slate-950/82 hover:bg-slate-800 active:bg-slate-700 border border-slate-700/80 text-white text-sm font-semibold transition-colors cursor-pointer touch-none"
            >
              Jump
            </button>
          )}
          {!hudState.isOnFoot && (
            <button
              type="button"
              aria-label="Horn (Space)"
              title="Horn (Space)"
              onPointerDown={() => controllerRef.current?.setHorn(true)}
              onPointerUp={() => controllerRef.current?.setHorn(false)}
              onPointerLeave={() => controllerRef.current?.setHorn(false)}
              onPointerCancel={() => controllerRef.current?.setHorn(false)}
              className="h-11 w-11 rounded-xl bg-slate-950/82 hover:bg-slate-800 active:bg-slate-700 border border-slate-700/80 text-amber-300 flex items-center justify-center transition-colors cursor-pointer touch-none"
            >
              <Megaphone className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onPointerDown={() => setTouchInput('brake', true)}
            onPointerUp={() => setTouchInput('brake', false)}
            onPointerLeave={() => setTouchInput('brake', false)}
            onPointerCancel={() => setTouchInput('brake', false)}
            className="h-11 px-5 rounded-xl bg-rose-600/92 hover:bg-rose-500 active:bg-rose-700 text-white text-sm font-semibold transition-colors cursor-pointer touch-none"
          >
            {hudState.isOnFoot ? 'Back' : 'Brake'}
          </button>
          <button
            type="button"
            onPointerDown={() => setTouchInput('gas', true)}
            onPointerUp={() => setTouchInput('gas', false)}
            onPointerLeave={() => setTouchInput('gas', false)}
            onPointerCancel={() => setTouchInput('gas', false)}
            className="h-11 px-6 rounded-xl bg-sky-300 hover:bg-sky-200 active:bg-sky-400 text-slate-950 text-sm font-semibold transition-colors cursor-pointer touch-none"
          >
            {hudState.isOnFoot ? 'Walk' : 'Gas'}
          </button>
        </div>

        {/* Roblox-style hotbar: 10 slots, keys 1-9 and 0 */}
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 flex items-end gap-1 sm:gap-1.5 pointer-events-none">
          {hudState.hotbar.map((slot, i) => {
            const key = i === 9 ? '0' : String(i + 1);
            const active = hudState.equippedSlot === i;
            return (
              <button
                key={i}
                type="button"
                onClick={() => controllerRef.current?.selectSlot(i)}
                title={slot.name ? `${slot.name} (${key})` : `Empty slot (${key})`}
                className={`relative h-10 w-10 sm:h-11 sm:w-11 rounded-lg border text-[10px] font-semibold flex flex-col items-center justify-center pointer-events-auto cursor-pointer transition-colors ${
                  active
                    ? 'bg-amber-400 border-amber-200 text-slate-950 shadow-lg'
                    : slot.name
                      ? 'bg-slate-900/90 border-slate-600 text-slate-100'
                      : 'bg-slate-950/60 border-slate-800 text-slate-500'
                }`}
              >
                <span className="absolute top-0.5 left-1 text-[9px] opacity-70">{key}</span>
                {slot.name ? <span className="text-base leading-none">🥤</span> : null}
              </button>
            );
          })}
        </div>

        {/* Floating on-foot neighbor start or world interact prompt */}
        {hudState.isOnFoot && (hudState.nearbyEventPrompt || hudState.interactPrompt) && !hudState.activeEventHint && (
          <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-20">
            <button
              type="button"
              onClick={() => controllerRef.current?.interactNearbyEvent()}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 active:bg-amber-500 text-slate-950 border border-amber-200 text-xs font-bold flex items-center gap-2 shadow-xl cursor-pointer whitespace-nowrap transition-colors"
            >
              <HeartHandshake className="w-4 h-4 shrink-0" />
              <span>Press E · {hudState.nearbyEventPrompt ?? hudState.interactPrompt}</span>
              {hudState.nearbyEventReward ? (
                <span className="font-mono tabular-nums text-emerald-950 bg-amber-200/80 px-1.5 py-0.5 rounded">
                  +${hudState.nearbyEventReward}
                </span>
              ) : null}
            </button>
          </div>
        )}

        {/* Minimal in-world live action cue while actively helping a neighbor */}
        {hudState.isOnFoot && hudState.activeEventHint && (
          <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <div className="px-4 py-1.5 rounded-xl bg-slate-950/90 border border-amber-400/70 text-amber-200 text-xs font-semibold flex items-center gap-2 shadow-xl whitespace-nowrap">
              <HeartHandshake className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              {hudState.activeEventHint}
            </div>
          </div>
        )}

        {/* Game over overlay: busted and arrested */}
        {hudState.gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-6">
            <div className="max-w-sm w-full rounded-2xl border border-rose-500/60 bg-slate-900/95 p-6 text-center shadow-2xl">
              <div className="mx-auto w-12 h-12 rounded-full bg-rose-500/15 border border-rose-500/50 flex items-center justify-center">
                <ShieldAlert className="w-6 h-6 text-rose-400" />
              </div>
              <h2 className="mt-3 text-2xl font-bold tracking-tight text-white">Busted</h2>
              <p className="mt-1.5 text-sm text-slate-300">
                The police wrecked your car and put you in cuffs.
              </p>
              <p className="mt-1 text-xs text-slate-500">Game over</p>
              <button
                type="button"
                onClick={handleReset}
                className="mt-5 w-full h-10 rounded-xl bg-sky-400 hover:bg-sky-300 active:bg-sky-500 text-slate-950 text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200"
              >
                <RotateCcw className="w-4 h-4" />
                Restart trip
              </button>
            </div>
          </div>
        )}

        {/* Dock toggle handle anchored bottom-center */}
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 z-20">
          <button
            type="button"
            onClick={() => setDockOpen((prev) => !prev)}
            aria-expanded={dockOpen}
            className="px-3.5 py-1 rounded-t-lg bg-slate-900 border border-b-0 border-slate-700/80 text-[11px] font-medium text-slate-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            {dockOpen ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                Hide controls
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                Controls
              </>
            )}
          </button>
        </div>
      </div>

      {/* Collapsible bottom dashboard & settings dock */}
      {dockOpen && (
        <div className="bg-slate-900 border-t border-slate-800 shrink-0">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-col gap-3">
            {/* Telemetry & gauges row */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-6 grid grid-cols-3 gap-3.5">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-slate-400 truncate">Integrity</span>
                    <span className="font-mono tabular-nums text-slate-100">
                      {hudState.integrity}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-transform duration-150 ease-out origin-left ${
                        hudState.integrity <= 30 ? 'bg-rose-500' : 'bg-sky-400'
                      }`}
                      style={{ transform: `scaleX(${hudState.integrity / 100})` }}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-slate-400 truncate">
                      {hudState.isRefueling
                        ? 'Pumping gas'
                        : hudState.isOutOfGas
                          ? 'Fuel · Empty'
                          : 'Fuel'}
                    </span>
                    <span
                      className={`font-mono tabular-nums ${
                        hudState.fuelPct <= 15
                          ? 'text-rose-400'
                          : hudState.isRefueling
                            ? 'text-emerald-400'
                            : 'text-slate-100'
                      }`}
                    >
                      {hudState.fuelPct}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-transform duration-150 ease-out origin-left ${fuelBarColor}`}
                      style={{ transform: `scaleX(${hudState.fuelPct / 100})` }}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-slate-400 flex items-center gap-1 truncate">
                      <Utensils className="w-3 h-3 shrink-0" />
                      {hudState.hungerPct <= 0
                        ? 'Starving'
                        : hudState.hungerPct <= 25
                          ? 'Hungry'
                          : 'Hunger'}
                    </span>
                    <span
                      className={`font-mono tabular-nums ${
                        hudState.hungerPct <= 15
                          ? 'text-rose-400'
                          : hudState.hungerPct <= 35
                            ? 'text-amber-400'
                            : 'text-emerald-300'
                      }`}
                    >
                      {hudState.hungerPct}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-transform duration-150 ease-out origin-left ${hungerBarColor} ${
                        hudState.hungerPct <= 15 ? 'animate-pulse' : ''
                      }`}
                      style={{ transform: `scaleX(${hudState.hungerPct / 100})` }}
                    />
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 grid grid-cols-4 gap-3 text-center sm:text-left">
                <div>
                  <div className="text-[11px] font-medium text-slate-400">Speed</div>
                  <div className="text-sm font-semibold font-mono tabular-nums text-white">
                    {hudState.speedMph} mph
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-400">Distance</div>
                  <div className="text-sm font-semibold font-mono tabular-nums text-white">
                    {hudState.distanceMiles.toFixed(2)} mi
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-400">GPS route</div>
                  <div className="text-sm font-semibold text-white truncate">
                    {hudState.gpsInstruction}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-400">Police</div>
                  <div className="flex items-center justify-center sm:justify-start gap-1.5">
                    <span className={`text-sm font-semibold ${policeClass}`}>
                      {hudState.policeStatus}
                    </span>
                    <div
                      aria-label={`${hudState.wantedStars} of 3 wanted stars`}
                      className="flex items-center gap-0.5"
                    >
                      {[1, 2, 3].map((star) => (
                        <Star
                          key={star}
                          className={`w-3 h-3 ${
                            star <= hudState.wantedStars
                              ? hudState.wantedStars >= 3
                                ? 'text-rose-400 fill-rose-400'
                                : 'text-amber-400 fill-amber-400'
                              : 'text-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Settings controls row */}
            <div className="pt-2.5 border-t border-slate-800/90 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-5 gap-y-3 items-end">
              <div className="lg:col-span-3 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-400">Start location</span>
                  <span
                    className="text-[10px] font-mono text-slate-500 tabular-nums"
                    title="World seed: each new trip picks a new town layout"
                  >
                    seed {hudState.worldSeed}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 h-9">
                  <button
                    type="button"
                    onClick={() => handleStartLocationChange('suburbs')}
                    className={`rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      startLocation === 'suburbs'
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Suburbs
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartLocationChange('city')}
                    className={`rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      startLocation === 'city'
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {CITY_NAME}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-3 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] font-medium">
                  <span className="text-slate-400">Top speed cap</span>
                  <span className="font-mono tabular-nums text-slate-100">{topSpeedCap} mph</span>
                </div>
                <div className="h-9 flex items-center">
                  <input
                    type="range"
                    min={15}
                    max={85}
                    step={5}
                    value={topSpeedCap}
                    onChange={(e) => setTopSpeedCap(Number(e.target.value))}
                    aria-label="Top speed cap"
                    className="rt-slider w-full"
                  />
                </div>
              </div>

              <div className="lg:col-span-2 flex flex-col gap-1">
                <label htmlFor="rt-tod" className="text-[11px] font-medium text-slate-400">
                  Time of day
                </label>
                <select
                  id="rt-tod"
                  value={timeOfDay}
                  onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}
                  className="h-9 rounded-lg bg-slate-950 border border-slate-800 px-3 text-xs font-medium text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                >
                  <option value="day">Day</option>
                  <option value="sunset">Sunset</option>
                  <option value="night">Night</option>
                </select>
              </div>

              <div className="lg:col-span-2 flex flex-col gap-1">
                <label htmlFor="rt-weather" className="text-[11px] font-medium text-slate-400">
                  Weather
                </label>
                <select
                  id="rt-weather"
                  value={weather}
                  onChange={(e) => setWeather(e.target.value as Weather)}
                  className="h-9 rounded-lg bg-slate-950 border border-slate-800 px-3 text-xs font-medium text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                >
                  <option value="clear">Clear sky</option>
                  <option value="rain">Rain</option>
                  <option value="fog">Fog</option>
                </select>
              </div>

              <div className="lg:col-span-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={handleRouteToGas}
                  className={`h-9 w-full px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    hudState.fuelPct <= 25 || hudState.routingToGas
                      ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
                  }`}
                >
                  <Fuel className="w-3.5 h-3.5 shrink-0" />
                  {hudState.routingToGas ? 'Routing to gas' : 'Route to gas'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
