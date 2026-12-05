/**
 * The validation dashboard's data path (OD-10 Deliverable 2): one read-only
 * pass over every student with analysis runs, reusing the per-student pattern
 * view's row gathering (run → chain item → probe turns) and the shared
 * aggregatePatterns judgment. Lives outside the page so the vitest derivation
 * test can run this exact path and compare it with a direct aggregatePatterns
 * call on the same rows.
 */
import { patternThresholdFromEnv, type PatternRunInput } from '../../analysis/patterns'
import { buildStudentValidation, cohortRollup, type CohortPatternRow, type StudentValidation } from '../../analysis/validation'
import { countCompletedAttempts, getChainForRun, getProbeTurns, getRunsForUser, listStudentsWithRuns } from '../../loop/queries'

export interface ValidationData {
  threshold: number
  students: StudentValidation[]
  cohort: CohortPatternRow[]
}

export function loadValidationData(): ValidationData {
  const threshold = patternThresholdFromEnv()
  const students = listStudentsWithRuns().map((student) => {
    const inputs: PatternRunInput[] = getRunsForUser(student.id).map((run) => ({
      run,
      item: getChainForRun(run).item ?? null,
      probeTurns: getProbeTurns(run.id),
    }))
    return buildStudentValidation({
      studentId: student.id,
      alias: student.alias,
      deleted: student.deletedAt !== null,
      attemptsCompleted: countCompletedAttempts(student.id),
      inputs,
      threshold,
    })
  })
  return { threshold, students, cohort: cohortRollup(students) }
}
