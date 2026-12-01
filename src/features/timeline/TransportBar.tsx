import { memo } from 'react';
import { Pause, Play, Repeat, Scan, SkipBack, SkipForward, StepBack, StepForward, Volume1, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { PLAYBACK_SPEEDS } from '../../lib/constants';
import { framesToSeconds, getPhaseAtFrame } from '../../lib/combatMath';
import { lastFrameIndex, MAX_PX_PER_FRAME, MIN_PX_PER_FRAME } from './timelineMath';
import { PHASE_COLORS } from './layout';
import { resumeAudio, useAudioSettings } from '../feel/audioSynth';

const PHASE_LABELS = { startup: 'Startup', active: 'Active', recovery: 'Recovery', neutral: 'Neutral' } as const;

/** Frame / seconds / phase readout. Isolated: the only transport part that re-renders every frame. */
export const FrameCounter = memo(function FrameCounter() {
  const frame = useCombatStore((s) => s.currentFrame);
  const move = useCombatStore(selectActiveMove);
  if (!move) return null;
  const last = lastFrameIndex(move.totalFrames);
  const phase = getPhaseAtFrame(move, frame);
  const color = PHASE_COLORS[phase];
  return (
    <div
      className="num flex h-7 shrink-0 items-center gap-2 rounded border border-forge-600 bg-forge-950 px-2 font-mono text-xs whitespace-nowrap"
      data-testid="frame-counter"
      data-frame={frame}
      data-phase={phase}
      title="Current frame (0-based) / last frame · time at 60 fps · phase"
    >
      <span className="text-forge-300">F</span>
      <span className="min-w-[3ch] text-right font-semibold text-slate-50">{frame}</span>
      <span className="text-forge-400">/ {last}</span>
      <span className="text-forge-400" aria-hidden="true">|</span>
      <span className="min-w-[6ch] text-right text-slate-300">{framesToSeconds(frame, move.fps).toFixed(3)}s</span>
      <span
        className="rounded px-1.5 py-px text-[11px] font-semibold tracking-wide uppercase"
        style={{ color, background: `${color}22`, boxShadow: `inset 0 0 0 1px ${color}55` }}
        data-testid="frame-counter-phase"
      >
        {PHASE_LABELS[phase]}
      </span>
    </div>
  );
});

/** Cue SFX master: mute toggle + volume (runtime setting, persisted in localStorage). */
export const AudioControls = memo(function AudioControls() {
  const muted = useAudioSettings((s) => s.muted);
  const volume = useAudioSettings((s) => s.volume);
  const silent = muted || volume <= 0;
  const Icon = silent ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Cue sound">
      <button
        type="button"
        className={`btn btn-icon ${muted ? 'btn-active' : 'btn-ghost'}`}
        data-testid="btn-audio-mute"
        aria-pressed={muted}
        aria-label={muted ? 'Unmute cue sounds' : 'Mute cue sounds'}
        title={muted ? '큐 효과음 음소거 해제' : '큐 효과음 음소거'}
        onClick={() => {
          void resumeAudio();
          useAudioSettings.getState().toggleMuted();
        }}
      >
        <Icon size={14} />
      </button>
      <input
        type="range"
        className="range w-16 @max-3xl:hidden"
        min={0}
        max={1}
        step={0.05}
        value={volume}
        aria-label="Cue sound volume"
        title={`큐 효과음 볼륨 ${Math.round(volume * 100)}%`}
        data-testid="audio-volume"
        onChange={(e) => {
          const a = useAudioSettings.getState();
          const v = Number(e.target.value);
          a.setVolume(v);
          if (a.muted && v > 0) a.setMuted(false);
        }}
      />
    </div>
  );
});

interface TransportBarProps {
  moveName: string;
  totalFrames: number;
  fps: number;
  ppf: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}

export const TransportBar = memo(function TransportBar({
  moveName,
  totalFrames,
  fps,
  ppf,
  onZoomIn,
  onZoomOut,
  onFit,
}: TransportBarProps) {
  const isPlaying = useCombatStore((s) => s.isPlaying);
  const isLooping = useCombatStore((s) => s.isLooping);
  const speed = useCombatStore((s) => s.playbackSpeed);
  const st = useCombatStore.getState;
  const last = lastFrameIndex(totalFrames);

  return (
    <div className="@container flex min-h-10 shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-forge-700 bg-forge-850 px-2 py-1" role="group" aria-label="Playback">
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="btn-first-frame"
          title="First frame (Home)"
          aria-label="First frame"
          onClick={() => st().setCurrentFrame(0)}
        >
          <SkipBack size={14} />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="btn-prev-frame"
          title="Previous frame (,)  ·  Shift+, = 10 frames"
          aria-label="Previous frame"
          onClick={(e) => st().stepFrame(e.shiftKey ? -10 : -1)}
        >
          <StepBack size={14} />
        </button>
        <button
          type="button"
          className={`btn btn-icon h-8 w-8 ${isPlaying ? 'btn-active' : 'btn-primary'}`}
          data-testid="btn-play"
          aria-pressed={isPlaying}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          onClick={() => {
            void resumeAudio(); // user gesture: unlock Web Audio for cue SFX
            st().togglePlay();
          }}
        >
          {isPlaying ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="btn-next-frame"
          title="Next frame (.)  ·  Shift+. = 10 frames"
          aria-label="Next frame"
          onClick={(e) => st().stepFrame(e.shiftKey ? 10 : 1)}
        >
          <StepForward size={14} />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="btn-last-frame"
          title={`Last frame (End) · F${last}`}
          aria-label="Last frame"
          onClick={() => st().setCurrentFrame(last)}
        >
          <SkipForward size={14} />
        </button>
      </div>

      <button
        type="button"
        className={`btn btn-icon ${isLooping ? 'btn-active' : 'btn-ghost'}`}
        data-testid="btn-loop"
        aria-pressed={isLooping}
        aria-label="Loop playback"
        title={isLooping ? 'Loop: on' : 'Loop: off'}
        onClick={() => st().toggleLoop()}
      >
        <Repeat size={14} />
      </button>

      <div className="flex shrink-0 items-center overflow-hidden rounded border border-forge-600" role="group" aria-label="Playback speed">
        {PLAYBACK_SPEEDS.map((sp) => (
          <button
            key={sp}
            type="button"
            className={`num h-7 px-2 text-[11px] font-semibold transition-colors ${
              speed === sp ? 'bg-ember-500/20 text-ember-300' : 'bg-forge-800 text-slate-400 hover:bg-forge-700 hover:text-slate-200'
            }`}
            data-testid={`speed-${sp}`}
            aria-pressed={speed === sp}
            title={`Playback speed ${sp}x`}
            onClick={() => st().setPlaybackSpeed(sp)}
          >
            {sp}x
          </button>
        ))}
      </div>

      <FrameCounter />

      <AudioControls />

      <div className="ml-1 flex min-w-0 flex-1 items-baseline gap-2 truncate text-xs" title={moveName}>
        <span className="truncate font-semibold text-slate-100" data-testid="timeline-move-name">
          {moveName}
        </span>
        <span className="num shrink-0 text-forge-300">
          {totalFrames}f · {framesToSeconds(totalFrames, fps).toFixed(3)}s
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="timeline-zoom-out"
          title="Zoom out (Ctrl+Wheel)"
          aria-label="Zoom out"
          disabled={ppf <= MIN_PX_PER_FRAME}
          onClick={onZoomOut}
        >
          <ZoomOut size={14} />
        </button>
        <span className="num w-11 text-center text-[11px] text-forge-300 @max-3xl:hidden" title="Pixels per frame" data-testid="timeline-zoom-level">
          {Math.round(ppf * 10) / 10}px
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="timeline-zoom-in"
          title="Zoom in (Ctrl+Wheel)"
          aria-label="Zoom in"
          disabled={ppf >= MAX_PX_PER_FRAME}
          onClick={onZoomIn}
        >
          <ZoomIn size={14} />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-testid="timeline-zoom-fit"
          title="Fit the whole move"
          aria-label="Fit to view"
          onClick={onFit}
        >
          <Scan size={14} />
        </button>
      </div>
    </div>
  );
});
