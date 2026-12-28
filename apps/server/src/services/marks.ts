import type { ResultRow, TestView } from '@voku/shared';

/**
 * The marks, as a file that opens in a markbook.
 *
 * Until now the results existed on one screen and nowhere else, so every test
 * ended with a teacher reading a list off a laptop and typing it into their
 * own spreadsheet — thirty numbers, by hand, every unit. Nothing new is
 * collected for this: it is the board's own table, in a file.
 *
 * Semicolons and a byte-order mark, like the worksheet: a German Windows Excel
 * opens a comma-separated file as one column per row and shows "Bürde" as
 * "BÃ¼rde", and a teacher meeting that at the end of a marking session will
 * not try twice.
 */

/** Columns, in the order a markbook wants them: who, then the mark. */
const HEADINGS = [
  'Name',
  'Percent',
  'Correct',
  'Reached',
  'Target',
  'State',
] as const;

const STATE: Record<ResultRow['state'], string> = {
  submitted: 'handed in',
  in_progress: 'still writing',
  not_started: 'not started',
};

export function marksCsv(test: TestView, rows: ResultRow[]): string {
  const escape = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  const line = (cells: Array<string | number>) => cells.map(escape).join(';');

  const body = [
    line([...HEADINGS]),
    ...rows.map((row) =>
      line([
        row.studentName,
        // A number, not "84%": a markbook has to be able to add them up.
        row.state === 'not_started' ? '' : row.percent,
        row.state === 'not_started' ? '' : row.correctCount,
        row.state === 'not_started' ? '' : row.reachedIndex,
        test.targetCount,
        STATE[row.state],
      ]),
    ),
  ]
    // Excel wants the trailing newline; without it the last row can be dropped.
    .join('\r\n')
    .concat('\r\n');

  return `\uFEFF${body}`;
}

/** A filename the teacher can find again in a folder of thirty downloads. */
export function marksFilename(className: string, title: string): string {
  const slug = (value: string) =>
    value.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return [slug(className), slug(title), 'marks'].filter(Boolean).join('-') + '.csv';
}
