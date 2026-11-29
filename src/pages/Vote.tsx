import { useEffect, useMemo, useState } from 'react';
import { useSession } from '../state/session';
import { useEvaluations, isCompleteAnswers } from '../state/evaluations';
import { summaries, summaryById, questionnaire, imageSrc, imageSrcSet } from '../lib/data';
import { navigate, useRoute } from '../lib/router';
import { EXCEPTIONAL_MAX_EUR, formatEUR } from '../lib/budget';
import { bestTimingLabel } from '../lib/labels';
import { formatScore, individualScore } from '../lib/statistics';
import { SecurityBadge, BudgetBadge, NoveltyBadge } from '../components/ui/Badges';
import { ScaleQuestion } from '../components/voting/ScaleQuestion';
import { isApiError, type Answers } from '../lib/api';
import type { DestinationSummary } from '../types/summary';

type Order = 'best' | 'id';
const ORDER_KEY = 'ge-vote-order-v1';

/** Destinations most likely to matter come first: rankable, then other eligible, conditional, excluded. */
function priority(s: DestinationSummary): number {
  if (s.securityStatus === 'eligible' && s.totalRealistic <= EXCEPTIONAL_MAX_EUR && !s.materialUncertainty) return 0;
  if (s.securityStatus === 'eligible') return 1;
  if (s.securityStatus === 'conditional') return 2;
  return 3;
}

/** Quick voting: one destination at a time, the five questions on one screen, "Save & next". */
export default function VotePage() {
  const { session, openSignIn } = useSession();
  if (!session) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-20 text-center">
        <p className="eyebrow text-bronze-600">Vote</p>
        <h1 className="mt-2 text-4xl font-semibold">Score the expeditions, one after another</h1>
        <p className="mx-auto mt-3 max-w-lg text-slate-600">Sign in with your personal access code, then answer five quick questions per destination. Each vote is saved the moment you press “Save &amp; next”.</p>
        <button type="button" className="btn-primary mt-6" onClick={openSignIn}>
          Sign in
        </button>
      </main>
    );
  }
  return <VoteFlow key={session.participant.id} me={session.participant.id} />;
}

function VoteFlow({ me }: { me: string }) {
  const route = useRoute();
  const { responses, results, novelty, submit, sending, ready } = useEvaluations();
  const [order, setOrder] = useState<Order>(() => (localStorage.getItem(ORDER_KEY) === 'id' ? 'id' : 'best'));
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [answers, setAnswers] = useState<Partial<Answers>>({});
  const [comments, setComments] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<{ id: string; score: number } | null>(null);
  const [showOthers, setShowOthers] = useState(false);

  const ordered = useMemo(
    () => [...summaries].sort((a, b) => (order === 'best' ? priority(a) - priority(b) : 0) || a.id.localeCompare(b.id)),
    [order],
  );
  const queue = onlyOpen ? ordered.filter((s) => !responses.has(s.id)) : ordered;
  const current = (route.destinationId ? summaryById.get(route.destinationId as never) : undefined) ?? queue[0] ?? null;
  const existing = current ? responses.get(current.id) : undefined;

  // Load this destination's saved answers (or a blank form) whenever the destination changes.
  useEffect(() => {
    const saved = current ? responses.get(current.id) : undefined;
    setAnswers(saved?.answers ?? {});
    setComments(saved?.comments ?? '');
    setError(null);
    setShowOthers(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, ready]);

  const nextAfter = (id: string): DestinationSummary | null => {
    const i = ordered.findIndex((s) => s.id === id);
    const rest = [...ordered.slice(i + 1), ...ordered.slice(0, Math.max(i, 0))];
    return rest.find((s) => !onlyOpen || !responses.has(s.id)) ?? null;
  };
  const goTo = (s: DestinationSummary | null) => {
    navigate(s ? { page: 'vote', destinationId: s.id } : { page: 'vote' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const save = async () => {
    if (!current || !isCompleteAnswers(answers)) return;
    setError(null);
    try {
      await submit(current.id, answers, comments.slice(0, questionnaire.commentMaxLength), current.version);
      setLastSaved({ id: current.id, score: individualScore(answers) });
      goTo(nextAfter(current.id));
    } catch (e) {
      setError(isApiError(e) ? e.message : 'Could not save. Your answers are kept as a draft on this device; try again.');
    }
  };

  const done = responses.size;
  const total = summaries.length;
  const answered = questionnaire.questions.filter((q) => typeof answers[q.id as keyof Answers] === 'number').length;
  const complete = isCompleteAnswers(answers);
  const busy = current ? !!sending[current.id] : false;
  const group = current ? results?.destinations[current.id] : undefined;
  const others = group?.revealed ? group.responses.filter((r) => r.participantId !== me) : [];
  const saved = lastSaved ? summaryById.get(lastSaved.id as never) : undefined;

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 lg:py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-bronze-600">Vote</p>
          <p className="mt-1 text-sm text-slate-600">
            <span className="num font-semibold text-slate-ink">{done}</span> of {total} voted
          </p>
          <div className="mt-1.5 h-1.5 w-56 max-w-full overflow-hidden rounded-full bg-sand-200" aria-hidden>
            <div className="h-full bg-bronze-600 transition-[width]" style={{ width: `${(done / total) * 100}%` }} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex overflow-hidden rounded-sm border border-slate-ink/20 font-semibold" role="group" aria-label="Which destinations">
            {([true, false] as const).map((v) => (
              <button key={String(v)} type="button" aria-pressed={onlyOpen === v} onClick={() => setOnlyOpen(v)} className={`px-2.5 py-1.5 ${onlyOpen === v ? 'bg-midnight-900 text-ivory' : 'text-slate-600'}`}>
                {v ? 'Not voted yet' : 'All'}
              </button>
            ))}
          </span>
          <label className="flex items-center gap-1.5">
            <span className="sr-only">Order</span>
            <select
              className="input w-auto px-2 py-1.5 text-xs"
              value={order}
              onChange={(e) => {
                const v = e.target.value as Order;
                setOrder(v);
                localStorage.setItem(ORDER_KEY, v);
              }}
            >
              <option value="best">Best candidates first</option>
              <option value="id">In number order</option>
            </select>
          </label>
        </div>
      </div>

      {saved && lastSaved && (
        <p role="status" className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-green-ok/30 bg-green-ok/10 px-3 py-2 text-sm">
          <span>
            ✓ Saved: <span className="font-semibold">{saved.country}</span> — your score <span className="num font-semibold">{formatScore(lastSaved.score)}</span>
          </span>
          <button type="button" className="text-xs font-semibold underline" onClick={() => goTo(saved)}>
            Change it
          </button>
          <button type="button" className="text-xs font-semibold underline" onClick={() => navigate({ page: 'group-results' })}>
            See results
          </button>
        </p>
      )}

      {!current ? (
        <section className="mt-10 rounded-sm border border-slate-ink/12 bg-paper p-8 text-center">
          <p className="font-display text-2xl font-semibold">You have voted on every destination.</p>
          <p className="mt-2 text-slate-600">You can still change any vote: switch to “All” above, or open My votes.</p>
          <button type="button" className="btn-primary mt-5" onClick={() => navigate({ page: 'group-results' })}>
            See the results →
          </button>
        </section>
      ) : (
        <>
          <article className="mt-5 overflow-hidden rounded-sm border border-slate-ink/12 bg-paper" aria-labelledby="vote-title">
            {current.hero && (
              <img
                key={current.id}
                src={imageSrc(current.hero.path, current.hero.widths.includes(960) ? 960 : current.hero.widths[0])}
                srcSet={imageSrcSet(current.hero.path, current.hero.widths)}
                sizes="(min-width: 768px) 46rem, 100vw"
                alt={current.hero.alt}
                className="aspect-[16/8] w-full object-cover"
              />
            )}
            <div className="p-4 sm:p-5">
              <p className="eyebrow text-[0.65rem] text-bronze-600">
                {current.id} · {current.country} — {current.region}
              </p>
              <h1 id="vote-title" className="mt-1 text-2xl font-semibold leading-tight sm:text-3xl">
                {current.title.split('—').pop()?.trim()}
              </h1>
              <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-slate-600">{current.summary}</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-slate-500">Duration</dt>
                  <dd className="num font-semibold">{current.totalDays} days</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Total per person</dt>
                  <dd className="num font-semibold">{formatEUR(current.totalRealistic)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Best timing</dt>
                  <dd className="font-semibold">{bestTimingLabel(current.februaryRating, current.marchRating, current.preferredMonth)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Security</dt>
                  <dd>
                    <SecurityBadge status={current.securityStatus} />
                  </dd>
                </div>
              </dl>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <BudgetBadge status={current.budgetStatus} />
                <NoveltyBadge entry={novelty?.[current.id]} signedIn />
                <button type="button" className="ml-auto text-sm font-semibold text-bronze-700 underline-offset-2 hover:underline" onClick={() => navigate({ page: 'explore', destinationId: current.id })}>
                  Read the full presentation →
                </button>
              </div>
              {group && group.count > 0 && (
                <div className="mt-3 border-t border-slate-ink/10 pt-3 text-xs text-slate-600">
                  {group.revealed ? (
                    others.length > 0 ? (
                      <>
                        Already voted: {others.map((o) => o.participantName).join(', ')}.{' '}
                        {showOthers ? (
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {others.map((o) => (
                              <span key={o.participantId} className="num rounded-full bg-sand-100 px-2 py-0.5 font-semibold text-slate-ink">
                                {o.participantName} {formatScore(o.individualScore, 1)}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <button type="button" className="font-semibold underline" onClick={() => setShowOthers(true)}>
                            Show their scores
                          </button>
                        )}
                      </>
                    ) : null
                  ) : (
                    <>
                      <span className="num">{group.count}/4</span> voted. Scores appear when all four have voted.
                    </>
                  )}
                </div>
              )}
            </div>
          </article>

          <form
            className="mt-6 space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {questionnaire.questions.map((q, i) => (
              <ScaleQuestion key={q.id} index={i + 1} question={q} value={answers[q.id as keyof Answers]} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
            ))}
            <details className="rounded-sm border border-slate-ink/12 bg-paper px-3 py-2" open={!!comments}>
              <summary className="cursor-pointer text-sm font-semibold">Add a comment (optional)</summary>
              <textarea
                className="input mt-2 min-h-20 w-full text-sm"
                maxLength={questionnaire.commentMaxLength}
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                placeholder="What tips it for you, or what worries you?"
              />
            </details>
            {error && (
              <p role="alert" className="text-sm text-red-warn">
                {error}
              </p>
            )}
            <div className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t border-slate-ink/10 bg-ivory/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
              <button type="submit" className="btn-primary flex-1 py-3 text-base sm:flex-none sm:px-8" disabled={!complete || busy}>
                {busy ? 'Saving…' : complete ? (existing ? 'Update & next →' : 'Save & next →') : `Answer all five (${answered}/5)`}
              </button>
              <button type="button" className="btn-ghost py-3" onClick={() => goTo(nextAfter(current.id))} disabled={busy}>
                Skip
              </button>
            </div>
          </form>
        </>
      )}
    </main>
  );
}
