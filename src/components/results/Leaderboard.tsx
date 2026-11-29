import { useMemo, useState } from 'react';
import { useEvaluations } from '../../state/evaluations';
import { useSession } from '../../state/session';
import { summaries, configuration, questionnaire } from '../../lib/data';
import { navigate } from '../../lib/router';
import { EXCEPTIONAL_MAX_EUR, formatEUR } from '../../lib/budget';
import { formatScore, individualScore, QUESTION_KEYS, type QuestionKey } from '../../lib/statistics';
import { SecurityBadge } from '../ui/Badges';
import { PARTICIPANT_COLOR } from './charts';
import type { DestinationSummary } from '../../types/summary';

type Filter = 'all' | 'complete' | 'rankable';

interface Row {
  s: DestinationSummary;
  count: number;
  revealed: boolean;
  scores: Record<string, number | null>;
  mean: number | null;
  meanByQ: Record<QuestionKey, number> | null;
  comments: { name: string; text: string }[];
  rankable: boolean;
  why: string | null;
}

const isRankable = (s: DestinationSummary) => s.securityStatus === 'eligible' && s.totalRealistic <= EXCEPTIONAL_MAX_EUR && !s.materialUncertainty;
const whyNot = (s: DestinationSummary): string | null =>
  s.securityStatus !== 'eligible' ? `Security: ${s.securityStatus}` : s.totalRealistic > EXCEPTIONAL_MAX_EUR ? 'Above €2,500' : s.materialUncertainty ? 'Budget still uncertain' : null;

/** Live leaderboard: every destination someone has voted on, best average first, everyone's score visible at a glance. */
export function Leaderboard() {
  const { session } = useSession();
  const { results, responses, completion } = useEvaluations();
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const me = session?.participant.id ?? '';

  const { rows, untouched } = useMemo(() => {
    const out: Row[] = [];
    const none: DestinationSummary[] = [];
    for (const s of summaries) {
      const r = results?.destinations[s.id];
      const own = responses.get(s.id);
      const count = r?.count ?? completion?.perDestination[s.id] ?? (own ? 1 : 0);
      if (count === 0 && !own) {
        none.push(s);
        continue;
      }
      const revealed = !!r?.revealed;
      const scores: Record<string, number | null> = {};
      for (const p of configuration.participants) scores[p.id] = null;
      const visible = revealed ? r!.responses : [];
      for (const v of visible) scores[v.participantId] = v.individualScore ?? individualScore(v.answers);
      if (own && scores[me] == null) scores[me] = individualScore(own.answers);
      let mean: number | null = null;
      let meanByQ: Record<QuestionKey, number> | null = null;
      if (visible.length > 0) {
        mean = visible.reduce((a, v) => a + (v.individualScore ?? individualScore(v.answers)), 0) / visible.length;
        meanByQ = Object.fromEntries(QUESTION_KEYS.map((k) => [k, visible.reduce((a, v) => a + v.answers[k], 0) / visible.length])) as Record<QuestionKey, number>;
      }
      const comments = visible.filter((v) => v.comments).map((v) => ({ name: v.participantName, text: v.comments as string }));
      out.push({ s, count, revealed, scores, mean, meanByQ, comments, rankable: isRankable(s), why: whyNot(s) });
    }
    out.sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1) || b.count - a.count || a.s.id.localeCompare(b.s.id));
    return { rows: out, untouched: none };
  }, [results, responses, completion, me]);

  const shown = rows.filter((r) => (filter === 'complete' ? r.count >= 4 : filter === 'rankable' ? r.rankable : true));
  const total = summaries.length;
  const live = results?.policy === 'always';

  return (
    <div className="mt-6">
      {/* Who has voted on how much */}
      <section aria-label="Votes per person" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {configuration.participants.map((p) => {
          const n = completion?.perParticipant[p.id] ?? (p.id === me ? responses.size : 0);
          return (
            <div key={p.id} className="rounded-sm border border-slate-ink/10 bg-paper px-3 py-2">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: PARTICIPANT_COLOR[p.id] }} />
                {p.name}
                {p.id === me && <span className="text-xs font-normal text-slate-500">(you)</span>}
              </p>
              <p className="num mt-0.5 text-xs text-slate-600">
                {n}/{total} voted
              </p>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-sand-200" aria-hidden>
                <div className="h-full" style={{ width: `${(n / total) * 100}%`, background: PARTICIPANT_COLOR[p.id] }} />
              </div>
            </div>
          );
        })}
      </section>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Leaderboard</h2>
          <p className="mt-0.5 text-sm text-slate-600">
            {live ? 'Live: every vote shows up here as soon as it is saved. ' : 'A destination’s scores appear once all four have voted on it. '}
            Averages with fewer than four votes are provisional.
          </p>
        </div>
        <div className="flex overflow-hidden rounded-sm border border-slate-ink/20 text-xs font-semibold" role="group" aria-label="Filter the leaderboard">
          {(
            [
              ['all', 'All voted'],
              ['complete', 'Voted by all 4'],
              ['rankable', 'Can win'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`px-2.5 py-1.5 ${filter === k ? 'bg-midnight-900 text-ivory' : 'text-slate-600'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="mt-4 rounded-sm border border-dashed border-slate-ink/20 p-8 text-center text-sm text-slate-500">
          {rows.length === 0 ? 'No votes yet.' : 'Nothing matches this filter yet.'}{' '}
          <button type="button" className="font-semibold text-bronze-700 underline" onClick={() => navigate({ page: 'vote' })}>
            Start voting →
          </button>
        </div>
      ) : (
        <ol className="mt-4 space-y-2">
          {shown.map((r, i) => {
            const expanded = open === r.s.id;
            return (
              <li key={r.s.id} data-id={r.s.id} className={`rounded-sm border bg-paper ${expanded ? 'border-bronze-600/50' : 'border-slate-ink/12'}`}>
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.s.id)} className="flex w-full items-start gap-3 p-3 text-left sm:items-center">
                  <span className="num w-7 shrink-0 pt-0.5 font-display text-xl font-semibold text-bronze-600 sm:pt-0">{r.mean != null ? i + 1 : '·'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold leading-tight">
                      {r.s.country} <span className="font-normal text-slate-500">— {r.s.region}</span>
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {configuration.participants.map((p) => (
                        <span key={p.id} className="num inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5 text-[0.7rem]" title={p.name}>
                          <span className="h-2 w-2 rounded-full" style={{ background: PARTICIPANT_COLOR[p.id] }} />
                          {p.name} <span className="font-semibold">{r.scores[p.id] != null ? formatScore(r.scores[p.id], 1) : '—'}</span>
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num block font-display text-2xl font-semibold leading-none">{r.mean != null ? formatScore(r.mean) : '—'}</span>
                    <span className="num mt-1 block text-[0.68rem] text-slate-500">{r.revealed || r.count >= 4 ? `${r.count}/4 voted` : `${r.count}/4 voted · hidden`}</span>
                  </span>
                </button>
                <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 pl-12 text-xs text-slate-600">
                  <SecurityBadge status={r.s.securityStatus} />
                  <span className="num font-semibold text-slate-ink">{formatEUR(r.s.totalRealistic)}</span>
                  {r.rankable ? (
                    <span className="chip border-green-ok/40 bg-green-ok/10 text-green-ok">{r.count >= 4 ? 'In the official ranking' : 'Can win once all 4 vote'}</span>
                  ) : (
                    <span className="chip border-slate-ink/20 text-slate-500">Can’t win: {r.why}</span>
                  )}
                </div>
                {expanded && (
                  <div className="border-t border-slate-ink/10 px-3 py-3 sm:pl-12">
                    {r.meanByQ ? (
                      <dl className="grid gap-1.5 text-xs sm:grid-cols-5">
                        {questionnaire.questions.map((q) => {
                          const v = r.meanByQ![q.id as QuestionKey];
                          return (
                            <div key={q.id}>
                              <dt className="text-slate-500">{q.label.replace(' appeal', '').replace('Overall ', '')}</dt>
                              <dd className="flex items-center gap-1.5">
                                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
                                  <span className="block h-full bg-bronze-600" style={{ width: `${v * 10}%` }} />
                                </span>
                                <span className="num w-7 text-right font-semibold">{v.toFixed(1)}</span>
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    ) : (
                      <p className="text-xs text-slate-500">The group’s answers stay hidden until all four have voted on this destination.</p>
                    )}
                    {r.comments.length > 0 && (
                      <ul className="mt-3 space-y-1 text-sm">
                        {r.comments.map((c, j) => (
                          <li key={j}>
                            <span className="font-semibold">{c.name}:</span> <span className="italic text-slate-600">“{c.text}”</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => navigate({ page: 'explore', destinationId: r.s.id })}>
                        Open the presentation
                      </button>
                      <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={() => navigate({ page: 'vote', destinationId: r.s.id })}>
                        {responses.has(r.s.id) ? 'Change my vote' : 'Vote on it'}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {untouched.length > 0 && (
        <details className="mt-6 rounded-sm border border-slate-ink/12 bg-paper px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold">Nobody has voted on these yet ({untouched.length})</summary>
          <ul className="mt-2 flex flex-wrap gap-1.5 pb-1">
            {untouched.map((s) => (
              <li key={s.id}>
                <button type="button" className="rounded-full border border-slate-ink/15 px-2.5 py-1 text-xs hover:border-bronze-600" onClick={() => navigate({ page: 'vote', destinationId: s.id })}>
                  {s.country} <span className="text-slate-500">— {s.region.split(/[,:(]/)[0].trim()}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
