import type { ResultRow, ResultsView } from '@voku/shared';
import type { Db } from '../db/index.js';
import { toTestView, type TestRow } from './tests.js';

/**
 * Who scored what, for the live board and for the file the teacher downloads.
 *
 * One function for both, so the marks in the markbook cannot disagree with the
 * marks on the wall. Every student in the class is listed, including the ones
 * with no attempt: an empty row is the information that somebody was away.
 */
export function resultsView(db: Db, test: TestRow, now = new Date()): ResultsView {
  const rows = db
    .all<{
      student_id: string;
      student_name: string;
      attempt_id: string | null;
      submitted_at: string | null;
      deadline_at: string | null;
      reached_index: number | null;
      correct_count: number | null;
      target_snapshot: number | null;
    }>(
      `SELECT s.id AS student_id, s.name AS student_name,
              a.id AS attempt_id, a.submitted_at, a.deadline_at,
              a.reached_index, a.correct_count, a.target_snapshot
         FROM students s
         LEFT JOIN attempts a
           ON a.student_id = s.id AND a.test_id = :t AND a.mode = 'graded'
        WHERE s.class_id = :c AND s.archived_at IS NULL
        ORDER BY s.name COLLATE NOCASE`,
      { t: test.id, c: test.class_id },
    )
    .map((row) => {
      const target = row.target_snapshot ?? test.target_count;
      const remaining = row.deadline_at
        ? Math.max(0, Math.round((new Date(row.deadline_at).getTime() - now.getTime()) / 1000))
        : null;
      return {
        studentId: row.student_id,
        studentName: row.student_name,
        attemptId: row.attempt_id,
        state: !row.attempt_id ? 'not_started' : row.submitted_at ? 'submitted' : 'in_progress',
        reachedIndex: row.reached_index ?? 0,
        correctCount: row.correct_count ?? 0,
        percent: target > 0 ? Math.round(((row.correct_count ?? 0) / target) * 100) : 0,
        secondsRemaining: row.submitted_at ? 0 : remaining,
      } satisfies ResultRow;
    });

  const finished = rows.filter((row) => row.state === 'submitted');
  return {
    test: toTestView(db, test),
    rows,
    // Only those who handed in: averaging a half-written attempt into the class
    // figure would say the class did worse than it did.
    classAveragePercent:
      finished.length === 0
        ? null
        : Math.round(finished.reduce((sum, row) => sum + row.percent, 0) / finished.length),
  };
}
