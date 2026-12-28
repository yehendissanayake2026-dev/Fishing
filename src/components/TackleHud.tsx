import { Eye, Pause, RotateCcw, Volume2, VolumeX, Waves, ChevronDown, ChevronUp } from 'lucide-react';
import { TACKLE_LOADOUTS, type PhysicsTelemetry, type TackleLoadout } from '../simulation/FishingPhysicsEngine';

interface TackleHudProps {
  telemetry: PhysicsTelemetry;
  backendLabel: string;
  dragNorm: number;
  loadout: TackleLoadout;
  underwaterCam: boolean;
  muted: boolean;
  dockCollapsed: boolean;
  onToggleDock: () => void;
  onChangeDrag: (value: number) => void;
  onSelectLoadout: (loadout: TackleLoadout) => void;
  onToggleUnderwater: () => void;
  onToggleMute: () => void;
  onPause: () => void;
  onResetCast: () => void;
  onTwitch: () => void;
  onActionDown: () => void;
  onActionUp: () => void;
}

export function TackleHud({
  telemetry,
  backendLabel,
  dragNorm,
  loadout,
  underwaterCam,
  muted,
  dockCollapsed,
  onToggleDock,
  onChangeDrag,
  onSelectLoadout,
  onToggleUnderwater,
  onToggleMute,
  onPause,
  onResetCast,
  onTwitch,
  onActionDown,
  onActionUp,
}: TackleHudProps) {
  const tensionPct = Math.min(100, Math.round(telemetry.tensionRatio * 100));
  const dragMarkerPct = Math.min(100, Math.round((telemetry.dragSettingN / telemetry.breakingStrainN) * 100));
  const isHooked = telemetry.castPhase === 'hooked';
  const isStrike = telemetry.fishState === 'Strike';
  const isCharging = telemetry.castPhase === 'charging';
  const isInWater = telemetry.castPhase === 'water';
  const isAirborne = telemetry.castPhase === 'airborne';

  const primaryActionLabel = isStrike
    ? 'SET HOOK'
    : isHooked
      ? 'HOLD TO REEL'
      : isInWater
        ? 'HOLD REEL'
        : isAirborne
          ? 'IN FLIGHT...'
          : isCharging
            ? `CHARGING ${Math.round(telemetry.castCharge * 100)}%`
            : 'HOLD TO CAST';

  const tensionBarColor =
    telemetry.tensionRatio > 0.82
      ? '#d95a43'
      : telemetry.dragSlipVelocityMs > 0.15
        ? '#e5a83b'
        : '#49b7b2';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-5">
      {/* Top Row: Minimal Corner Readouts & Utility Icons */}
      <div className="flex items-start justify-between gap-2 sm:gap-4">
        {/* Top-Left Readouts */}
        <div className="hud-surface min-w-0 rounded-xl px-2.5 py-2 sm:px-4 sm:py-2.5 text-[#f6f1e7]">
          <div className="flex items-baseline gap-3 sm:gap-5">
            <div>
              <div className="text-[10px] sm:text-[11px] font-medium tracking-wider text-[#b7cbd6]">CATCH</div>
              <div className="font-mono-num text-lg sm:text-2xl font-semibold leading-none">{telemetry.caughtCount}</div>
            </div>
            <div>
              <div className="text-[10px] sm:text-[11px] font-medium tracking-wider text-[#b7cbd6]">VALUE</div>
              <div className="font-mono-num text-lg sm:text-2xl font-semibold leading-none text-[#ecc06b]">
                ${telemetry.totalEarnings}
              </div>
            </div>
            <div>
              <div className="text-[10px] sm:text-[11px] font-medium tracking-wider text-[#b7cbd6]">LINE</div>
              <div className="font-mono-num text-sm sm:text-lg font-semibold leading-none">
                {telemetry.lineOutM.toFixed(1)}m
              </div>
            </div>
          </div>
          <div className="mt-1 sm:mt-1.5 flex items-center gap-1.5 sm:gap-2 text-[10px] sm:text-[11px] text-[#9eb6c4] truncate">
            <span>{backendLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{telemetry.fishState}</span>
            {telemetry.bestCatchKg > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#ecc06b]">Best {telemetry.bestCatchKg.toFixed(1)} kg</span>
              </>
            )}
          </div>
        </div>

        {/* Top-Right Utility Controls */}
        <div className="pointer-events-auto grid grid-cols-2 gap-1.5 sm:flex sm:items-center sm:gap-2 shrink-0">
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleUnderwater();
            }}
            aria-label={underwaterCam ? 'Switch to surface camera' : 'Switch to underwater lure camera'}
            className={`hud-surface flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg transition-colors ${
              underwaterCam ? 'text-[#5cd6cf]' : 'text-[#f6f1e7] hover:text-[#ecc06b]'
            }`}
            title="Underwater Cam (V)"
          >
            <Eye className="h-4 w-4" />
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="hud-surface flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg text-[#f6f1e7] transition-colors hover:text-[#ecc06b]"
            title="Mute (M)"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            aria-label="Pause game"
            className="hud-surface flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg text-[#f6f1e7] transition-colors hover:text-[#ecc06b]"
            title="Pause (P)"
          >
            <Pause className="h-4 w-4" />
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onResetCast();
            }}
            aria-label="Reset cast"
            className="hud-surface flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg text-[#f6f1e7] transition-colors hover:text-[#ecc06b]"
            title="Reset Cast (R)"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Center Status Banner (only on Strike, Hooked, Landed, Broken, High-Stick) */}
      <div className="flex flex-col items-center gap-2">
        {(isStrike || telemetry.lastEventText) && (
          <div className="hud-surface rounded-lg px-5 py-2 text-center text-sm font-semibold tracking-wide text-[#f6f1e7] hud-text-shadow">
            {isStrike
              ? 'Strike! Press Space or Pull to set hook'
              : telemetry.lastEventText}
          </div>
        )}
        {telemetry.highStickWarning && (
          <div className="rounded-md bg-[#b63c2c]/95 px-3 py-1 text-xs font-semibold text-[#f6f1e7]">
            High-Stick Warning — Lower Rod (S)
          </div>
        )}
      </div>

      {/* Bottom Unified Collapsible Control Dock */}
      <div className="flex flex-col items-center">
        <button
          type="button"
          onClick={onToggleDock}
          className="pointer-events-auto mb-1.5 flex items-center gap-1 rounded-t-md bg-[#0d212f]/85 px-3 py-1 text-[11px] font-medium text-[#c8dae4] hover:text-white"
        >
          {dockCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {dockCollapsed ? 'Show Controls' : 'Hide Controls'}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto hud-surface w-full max-w-[920px] rounded-xl px-4 py-3 text-[#f6f1e7]">
            {/* Row 1: Tension / Cast Charge Meter + Primary Action */}
            <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
              <div className="min-w-[200px] flex-1">
                <div className="mb-1 flex items-center justify-between text-[11px] text-[#c2d4df]">
                  <span>
                    {isCharging
                      ? 'Cast Power'
                      : telemetry.dragSlipVelocityMs > 0.15
                        ? `Drag Slipping · ${telemetry.dragSlipVelocityMs.toFixed(1)} m/s`
                        : isHooked
                          ? `${telemetry.fishName ?? 'Fish'} · ${telemetry.fishState}`
                          : 'Line Tension'}
                  </span>
                  <span className="font-mono-num">
                    {isCharging
                      ? `${Math.round(telemetry.castCharge * 100)}%`
                      : `${telemetry.netTensionN.toFixed(0)} / ${telemetry.breakingStrainN.toFixed(0)} N`}
                  </span>
                </div>
                <div className="relative h-3 w-full overflow-hidden rounded-full bg-[#091823]">
                  <div
                    className="h-full transition-all duration-75"
                    style={{
                      width: `${isCharging ? telemetry.castCharge * 100 : tensionPct}%`,
                      backgroundColor: isCharging ? '#ecc06b' : tensionBarColor,
                    }}
                  />
                  {!isCharging && (
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-[#f6f1e7]"
                      style={{ left: `${dragMarkerPct}%` }}
                      title={`Drag Clutch: ${telemetry.dragSettingN.toFixed(0)} N`}
                    />
                  )}
                </div>
                {isHooked && (
                  <div className="mt-1.5 flex items-center gap-2 text-[10px] text-[#a9c2d0]">
                    <span>Stamina</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#091823]">
                      <div
                        className="h-full bg-[#ecc06b] transition-all duration-75"
                        style={{ width: `${Math.round(telemetry.fishStamina)}%` }}
                      />
                    </div>
                    <span className="font-mono-num">{Math.round(telemetry.fishStamina)}%</span>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onPointerDown={onActionDown}
                  onPointerUp={onActionUp}
                  onPointerLeave={onActionUp}
                  className="min-w-[132px] whitespace-nowrap rounded-lg bg-[#d99b3c] px-4 py-2 text-xs font-bold tracking-wide text-[#0f2433] transition-colors hover:bg-[#eab356] active:bg-[#c88a2e]"
                >
                  {primaryActionLabel}
                </button>
                <button
                  type="button"
                  onClick={onTwitch}
                  className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#1d4558] px-3 py-2 text-xs font-semibold text-[#f6f1e7] transition-colors hover:bg-[#275971]"
                >
                  <Waves className="h-3.5 w-3.5" />
                  Jig (Q)
                </button>
              </div>
            </div>

            {/* Row 2: Drag Clutch Slider + Tackle Loadout Selector */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-2.5">
              <div className="flex items-center gap-2.5">
                <label htmlFor="drag-slider" className="text-[11px] font-medium text-[#b7cbd6] whitespace-nowrap">
                  Drag Clutch
                </label>
                <input
                  id="drag-slider"
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={dragNorm}
                  onChange={(e) => onChangeDrag(Number(e.target.value))}
                  className="h-1.5 w-28 accent-[#d99b3c]"
                />
                <span className="font-mono-num text-[11px] text-[#f6f1e7] w-14">
                  {telemetry.dragSettingN.toFixed(0)} N
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {TACKLE_LOADOUTS.map((lo) => {
                  const active = lo.id === loadout.id;
                  return (
                    <button
                      key={lo.id}
                      type="button"
                      onClick={() => onSelectLoadout(lo)}
                      className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-[#f6f1e7] text-[#102636]'
                          : 'bg-[#173549] text-[#c5d7e2] hover:bg-[#214861]'
                      }`}
                    >
                      {lo.label.replace(' Rig', '')}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
