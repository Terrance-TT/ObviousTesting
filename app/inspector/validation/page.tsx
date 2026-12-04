/**
 * The researcher validation dashboard (OD-10 Deliverable 2): does recurring,
 * student-specific evidence actually accumulate — per student and across the
 * cohort — and how quickly does it recur. Read-only like every inspector
 * page: queries read, actions write. Behind the same ORBIT_INSPECTOR_KEY gate
 * as the rest of /inspector/* (middleware.ts).
 *
 * The per-student pattern judgment is the shared aggregatePatterns call (D8);
 * this page adds only the time-to-recurrence derivation and the cohort
 * rollup. No reflection-adjacent prose renders here — counts, signal ids and
 * timestamps only; evidence prose and run detail live in the run inspector.
 */
import Link from 'next/link'
import { formatDurationMs } from '../../analysis/validation'
import { loadValidationData } from './data'

export const dynamic = 'force-dynamic'

function renderStamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

export default function ValidationDashboard() {
  const { threshold, students, cohort } = loadValidationData()
  const studentsAtThreshold = students.filter((student) => student.patterns.errPatterns.length > 0 || student.patterns.causePatterns.length > 0).length

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">Validation dashboard</h1>
      <p className="mt-2 text-sm text-stone-600">
        Whether recurring evidence actually accumulates: per-student evidence, patterns at threshold, and how quickly each
        pattern recurs. Pattern judgments are the same read-time aggregation the pattern inspector renders.
      </p>
      <p className="mt-2 text-xs text-stone-500" data-testid="validation-summary">
        Threshold {threshold} · {students.length} student{students.length === 1 ? '' : 's'} with runs ·{' '}
        {studentsAtThreshold} at threshold on at least one pattern
      </p>

      <section className="mt-8" data-testid="cohort-rollup">
        <h2 className="text-lg font-medium">Cohort rollup</h2>
        <p className="mt-1 text-xs text-stone-500">
          How many students have crossed the threshold on each pattern family. Strictly aggregate — each student counts
          once per pattern, and no student content appears here.
        </p>
        {cohort.length > 0 ? (
          <table className="mt-3 w-full max-w-xl text-sm" data-testid="cohort-table">
            <thead>
              <tr className="text-left text-xs text-stone-500">
                <th className="py-1 pr-4 font-medium">Layer</th>
                <th className="py-1 pr-4 font-medium">Pattern</th>
                <th className="py-1 font-medium">Students at threshold</th>
              </tr>
            </thead>
            <tbody>
              {cohort.map((row) => (
                <tr key={`${row.layer}:${row.signalId}`} data-testid={`cohort-row-${row.layer}-${row.signalId}`} className="border-t border-stone-200">
                  <td className="py-1.5 pr-4 text-xs text-stone-500">{row.layer}</td>
                  <td className="py-1.5 pr-4 font-mono text-xs">{row.signalId}</td>
                  <td className="py-1.5" data-testid="cohort-student-count">
                    {row.studentsAtThreshold}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-3 text-sm text-stone-500" data-testid="cohort-empty">
            No pattern has crossed the threshold for any student yet.
          </p>
        )}
      </section>

      <section className="mt-10" data-testid="validation-students">
        <h2 className="text-lg font-medium">Per-student evidence</h2>
        <div className="mt-3 space-y-4">
          {students.map((student) => (
            <article key={student.studentId} className="rounded-lg border border-stone-200 bg-white p-5" data-testid={`validation-student-${student.studentId.slice(0, 8)}`}>
              <header className="flex items-center justify-between">
                <h3 className="font-medium">
                  {student.deleted || student.alias === null ? 'redacted' : student.alias}
                  {student.deleted && <span className="ml-2 text-xs text-stone-500">deleted</span>}
                </h3>
                <a
                  href={`/inspector/patterns?userId=${student.studentId}`}
                  className="text-xs text-stone-600 underline hover:text-accent"
                  data-testid="student-patterns-link"
                >
                  pattern view →
                </a>
              </header>
              <p className="mt-2 text-xs text-stone-600" data-testid="student-evidence">
                {student.attemptsCompleted} attempt{student.attemptsCompleted === 1 ? '' : 's'} completed ·{' '}
                {student.patterns.completeAnalyses} complete anal{student.patterns.completeAnalyses === 1 ? 'ysis' : 'yses'} ·{' '}
                {student.patterns.probeRate === null
                  ? 'no complete analyses yet'
                  : `${student.patterns.probesTriggered}/${student.patterns.completeAnalyses} complete analyses triggered a probe (${Math.round(student.patterns.probeRate * 100)}%)`}
              </p>

              {student.recurrence.length === 0 ? (
                <p className="mt-3 text-sm text-stone-500" data-testid="student-validation-empty">
                  No pattern crossed the threshold for this student yet.
                </p>
              ) : (
                <ul className="mt-3 space-y-3" data-testid="student-patterns">
                  {student.recurrence.map((recurrence) => (
                    <li key={`${recurrence.layer}:${recurrence.signalId}`} data-testid={`student-pattern-${recurrence.signalId}`}>
                      <span className="font-mono text-sm">{recurrence.signalId}</span>{' '}
                      <span
                        className={
                          recurrence.layer === 'observed-err'
                            ? 'rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800'
                            : 'rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800'
                        }
                      >
                        {recurrence.layer} · {recurrence.count} {recurrence.count === 1 ? 'recurrence' : 'recurrences'}
                      </span>
                      <p className="mt-1 text-xs text-stone-600" data-testid="pattern-recurrence">
                        First support {renderStamp(recurrence.firstSupportAt)} · most recent{' '}
                        {renderStamp(recurrence.mostRecentSupportAt)} · span {formatDurationMs(recurrence.spanMs)} · gaps{' '}
                        {recurrence.gapsMs.map((gap) => formatDurationMs(gap)).join(', ')}
                      </p>
                      <p className="text-xs text-stone-500">
                        Supporting runs:{' '}
                        {recurrence.supportingRunIds.map((runId) => (
                          <Link key={runId} href={`/inspector/${runId}`} className="font-mono underline hover:text-accent" data-testid="recurrence-run-link">
                            {runId.slice(0, 8)}
                          </Link>
                        ))}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
          {students.length === 0 && (
            <p className="text-sm text-stone-500" data-testid="validation-no-students">
              No students with analysis runs yet — complete a loop first.
            </p>
          )}
        </div>
      </section>
    </main>
  )
}
