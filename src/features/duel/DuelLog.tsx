import { ScrollText } from 'lucide-react';
import type { DuelLogKind } from './duelEngine';
import { useDuelStore } from './duelRuntime';
import { plural } from '../../components/ui/format';

export const LOG_KIND_META: Record<DuelLogKind, { color: string; label: string }> = {
  perfect_parry: { color: '#e879f9', label: 'Perfect parry' },
  parry: { color: '#38bdf8', label: 'Parry' },
  parry_early: { color: '#facc15', label: 'Parry early' },
  parry_late: { color: '#fb923c', label: 'Parry late' },
  parry_fail: { color: '#ef4444', label: 'Parry failed' },
  evade: { color: '#f8fafc', label: 'Evade' },
  player_hurt: { color: '#f87171', label: 'Hit taken' },
  counter_hit: { color: '#fbbf24', label: 'Counter hit' },
  punish: { color: '#4ade80', label: 'Punish' },
  hit: { color: '#cbd5e1', label: 'Hit' },
  poise_break: { color: '#c084fc', label: 'Poise break' },
  phase: { color: '#f43f5e', label: 'Phase' },
  ko: { color: '#f97316', label: 'K.O.' },
  death: { color: '#ef4444', label: 'Death' },
  info: { color: '#7886a3', label: 'Info' },
  blocked: { color: '#93c5fd', label: 'Blocked' },
  guard_break: { color: '#f43f5e', label: 'Guard break' },
  combo: { color: '#fde047', label: 'True combo' },
  sidestep: { color: '#a7f3d0', label: 'Sidestep whiff' },
  fps_miss: { color: '#fb7185', label: 'Missed (fps)' },
  input: { color: '#94a3b8', label: 'Input latency' },
  charge: { color: '#fdba74', label: 'Charge' },
  training: { color: '#64748b', label: 'Training' },
};

/** Live judgement log, newest first. */
export function DuelLog() {
  const log = useDuelStore((s) => s.log);
  return (
    <section className="panel min-h-0 flex-1" aria-labelledby="duel-log-title">
      <div className="panel-header justify-between">
        <span className="flex items-center gap-1.5">
          <ScrollText size={13} aria-hidden="true" />
          <h3 id="duel-log-title">Judgement log</h3>
        </span>
        <span className="num text-forge-400 normal-case">{plural(log.length, 'entry', 'entries')}</span>
      </div>
      <ol className="panel-body flex flex-col gap-px p-1.5 font-mono text-[11px]" data-testid="duel-log" data-count={log.length}>
        {log.length === 0 && <li className="p-2 font-sans text-xs text-slate-400">Parries, evades and hits appear here with their exact frame data.</li>}
        {[...log].reverse().map((e) => {
          const meta = LOG_KIND_META[e.kind];
          return (
            <li
              key={e.id}
              className="flex gap-2 rounded px-1.5 py-1 hover:bg-forge-800"
              data-testid="duel-log-entry"
              data-kind={e.kind}
              data-frame={e.frame}
              data-offset={e.offset ?? ''}
              data-enemy={e.enemy !== undefined ? e.enemy + 1 : undefined}
              title={e.detail}
            >
              <span className="num w-12 shrink-0 text-right text-forge-400">f{e.frame}</span>
              <span className="min-w-0 flex-1">
                <span className="font-semibold" style={{ color: meta.color }}>
                  {e.text}
                </span>
                {e.detail && <span className="block font-sans text-[11px] break-words text-forge-400">{e.detail}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
