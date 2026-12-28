import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FishingGameCanvas,
  type CanvasBridgeActions,
  type ScreenMode,
} from './components/FishingGameCanvas';
import { TackleHud } from './components/TackleHud';
import {
  TACKLE_LOADOUTS,
  type PhysicsTelemetry,
  type TackleLoadout,
} from './simulation/FishingPhysicsEngine';

const INITIAL_TELEMETRY: PhysicsTelemetry = {
  castPhase: 'ready',
  castCharge: 0,
  lineOutM: 1.4,
  spoolRemainingM: 118.6,
  lineSlackM: 0,
  netTensionN: 0,
  dragSettingN: 24,
  breakingStrainN: 70,
  tensionRatio: 0,
  dragSlipVelocityMs: 0,
  crankRPM: 0,
  fishState: 'Patrol',
  fishStamina: 100,
  fishLactate: 0,
  fishDistanceM: 0,
  fishName: null,
  fishMassKg: 0,
  lurePos: { x: 0, y: 1.5, z: -2 },
  lureSpeedMs: 0,
  lureSubmergedDepthM: 0,
  nibbleActive: false,
  strikeWindowS: 0,
  caughtCount: 0,
  totalEarnings: 0,
  bestCatchKg: 0,
  bestCatchName: '',
  rodTensionWorld: { x: 0, y: 0, z: 0 },
  lastEventText: null,
  highStickWarning: false,
};

export default function App() {
  const [screen, setScreen] = useState<ScreenMode>(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('autostart') === '1') {
      return 'playing';
    }
    return 'title';
  });
  const [telemetry, setTelemetry] = useState<PhysicsTelemetry>(INITIAL_TELEMETRY);
  const [backendLabel, setBackendLabel] = useState<string>('WebGPU');
  const [dragNorm, setDragNorm] = useState<number>(0.55);
  const [loadout, setLoadout] = useState<TackleLoadout>(TACKLE_LOADOUTS[0]);
  const [underwaterCam, setUnderwaterCam] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);

  const actionsRef = useRef<CanvasBridgeActions | null>(null);

  useEffect(() => {
    document.body.dataset.state = screen;
  }, [screen]);

  const startPlay = useCallback(() => {
    setScreen('playing');
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screen === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        startPlay();
      } else if (e.code === 'KeyM' && !e.repeat) {
        setMuted((prev) => !prev);
      } else if (e.code === 'KeyV' && !e.repeat && screen === 'playing') {
        setUnderwaterCam((prev) => !prev);
        actionsRef.current?.toggleUnderwaterCam();
      } else if (e.code === 'KeyH' && !e.repeat && screen === 'playing') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, startPlay]);

  const handleRegisterActions = useCallback((actions: CanvasBridgeActions) => {
    actionsRef.current = actions;
  }, []);

  const handleTelemetry = useCallback((next: PhysicsTelemetry, label: string) => {
    setTelemetry(next);
    setBackendLabel(label);
  }, []);

  const handleChangeDrag = (val: number) => {
    setDragNorm(val);
    actionsRef.current?.setDragNorm(val);
  };

  const handleSelectLoadout = (lo: TackleLoadout) => {
    setLoadout(lo);
    actionsRef.current?.setLoadout(lo);
  };

  const handleToggleUnderwater = () => {
    setUnderwaterCam((prev) => !prev);
    actionsRef.current?.toggleUnderwaterCam();
  };

  const handleToggleMute = () => {
    setMuted((prev) => !prev);
    actionsRef.current?.toggleMute();
  };

  const handlePauseToggle = useCallback(() => {
    setScreen((prev) => (prev === 'playing' ? 'paused' : prev === 'paused' ? 'playing' : prev));
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#163a4f]">
      {/* Isolated Full-Viewport WebGPU Canvas */}
      <FishingGameCanvas
        screen={screen}
        dragNorm={dragNorm}
        loadout={loadout}
        underwaterCam={underwaterCam}
        muted={muted}
        onTelemetry={handleTelemetry}
        onRegisterActions={handleRegisterActions}
        onRequestPause={handlePauseToggle}
      />

      {/* Title Screen Overlay positioned over calm upper-left sky negative space */}
      {screen === 'title' && (
        <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-8 sm:p-12">
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#081a28]/72 via-[#081a28]/32 to-transparent" />
          <div className="relative z-10 max-w-md">
            {/* Bespoke inline SVG Maritime Emblem + Wordmark */}
            <svg viewBox="0 0 360 88" className="h-auto w-[280px] sm:w-[340px]" aria-label="Harborline">
              <defs>
                <filter id="titleShadow" x="-10%" y="-10%" width="125%" height="135%">
                  <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#091b2a" floodOpacity="0.65" />
                </filter>
              </defs>
              <g filter="url(#titleShadow)">
                <path
                  d="M18 46 Q46 22 74 46"
                  fill="none"
                  stroke="#ecc06b"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <path
                  d="M28 54 L64 54 L58 64 L34 64 Z"
                  fill="#f6f1e7"
                  stroke="#0f2433"
                  strokeWidth="2"
                />
                <line x1="46" y1="26" x2="46" y2="54" stroke="#f6f1e7" strokeWidth="2.5" />
                <path d="M46 28 L61 42 L46 42 Z" fill="#d95a43" />
                <text
                  x="88"
                  y="56"
                  fill="#f6f1e7"
                  fontFamily="Fraunces, Georgia, serif"
                  fontSize="40"
                  fontWeight="700"
                  letterSpacing="1"
                >
                  Harborline
                </text>
                <line x1="88" y1="68" x2="312" y2="68" stroke="#ecc06b" strokeOpacity="0.8" strokeWidth="1.5" />
              </g>
            </svg>

            <div className="pointer-events-auto mt-6 flex items-center gap-4">
              <button
                type="button"
                data-start="true"
                onClick={startPlay}
                className="rounded-lg bg-[#d99b3c] px-7 py-3 text-sm font-bold tracking-wide text-[#0f2433] shadow-lg transition-colors hover:bg-[#ebb459]"
              >
                Set Sail
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = TACKLE_LOADOUTS[(TACKLE_LOADOUTS.findIndex((l) => l.id === loadout.id) + 1) % TACKLE_LOADOUTS.length];
                  handleSelectLoadout(next);
                }}
                className="hud-surface rounded-lg px-4 py-3 text-xs font-semibold text-[#f6f1e7] transition-colors hover:text-[#ecc06b]"
              >
                {loadout.label}
              </button>
            </div>
          </div>

          {/* Flat Single-Line Control Hint in bottom safe margin */}
          <div className="relative z-10 text-xs font-medium tracking-wide text-[#f6f1e7] hud-text-shadow">
            Hold Space / Click Cast &amp; Reel · W/S Rod Pitch · A/D Aim · Q Jig · V Underwater Cam · P Pause
          </div>
        </div>
      )}

      {/* Active Playing HUD */}
      {screen === 'playing' && (
        <TackleHud
          telemetry={telemetry}
          backendLabel={backendLabel}
          dragNorm={dragNorm}
          loadout={loadout}
          underwaterCam={underwaterCam}
          muted={muted}
          dockCollapsed={dockCollapsed}
          onToggleDock={() => setDockCollapsed((v) => !v)}
          onChangeDrag={handleChangeDrag}
          onSelectLoadout={handleSelectLoadout}
          onToggleUnderwater={handleToggleUnderwater}
          onToggleMute={handleToggleMute}
          onPause={handlePauseToggle}
          onResetCast={() => actionsRef.current?.resetCast()}
          onTwitch={() => actionsRef.current?.triggerTwitch()}
          onActionDown={() => actionsRef.current?.setHoldAction(true)}
          onActionUp={() => actionsRef.current?.setHoldAction(false)}
        />
      )}

      {/* Pause Modal */}
      {screen === 'paused' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#081520]/60 p-4">
          <div className="hud-surface-warm w-full max-w-sm rounded-2xl p-6 text-center">
            <h2 className="font-display text-3xl font-bold text-[#102636]">Paused</h2>
            <div className="mt-4 grid grid-cols-2 gap-3 text-left">
              <div className="rounded-lg bg-[#102636]/6 px-3 py-2">
                <div className="text-[11px] font-medium text-[#4e6778]">Catch</div>
                <div className="font-mono-num text-xl font-bold text-[#102636]">{telemetry.caughtCount}</div>
              </div>
              <div className="rounded-lg bg-[#102636]/6 px-3 py-2">
                <div className="text-[11px] font-medium text-[#4e6778]">Earnings</div>
                <div className="font-mono-num text-xl font-bold text-[#102636]">${telemetry.totalEarnings}</div>
              </div>
            </div>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handlePauseToggle}
                className="w-full rounded-lg bg-[#102636] py-2.5 text-sm font-semibold text-[#f6f1e7] hover:bg-[#193b52]"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={() => {
                  actionsRef.current?.resetCast();
                  setScreen('playing');
                }}
                className="w-full rounded-lg border border-[#102636]/20 py-2.5 text-sm font-semibold text-[#102636] hover:bg-[#102636]/5"
              >
                Reset Cast
              </button>
              <button
                type="button"
                onClick={() => setScreen('title')}
                className="w-full rounded-lg py-2 text-xs font-medium text-[#4e6778] hover:text-[#102636]"
              >
                Return to Title
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
