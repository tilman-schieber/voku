import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestServer } from './helpers.js';
import { STUDENT_COOKIE } from '../src/middleware/auth.js';
import { marksCsv, marksFilename } from '../src/services/marks.js';

/**
 * The marks as a file.
 *
 * Every test used to end with a teacher reading thirty numbers off a screen
 * and typing them into a markbook. Nothing new is collected for this — it is
 * the live board's own table — so the thing worth stating is that the file
 * says the same as the board, and that it opens on a German Windows without
 * anybody having to know what an encoding is.
 */

let server: TestServer;
let classId: string;
let testId: string;
let students: Array<{ id: string; name: string; token: string }>;

const GLOSSARY = [
  'reluctant;widerwillig',
  'thorough;gründlich',
  'scarcely;kaum',
  'ambush;Hinterhalt',
  'nevertheless;dennoch',
  'ruthless;rücksichtslos',
].join('\n');

async function asTeacher<T>(fn: () => Promise<T>): Promise<T> {
  const studentCookie = server.cookie(STUDENT_COOKIE);
  server.clearCookies();
  await server.post('/api/admin/auth/login', {
    email: 'teacher@school.de',
    password: 'hunter2hunter2',
  });
  const result = await fn();
  server.clearCookies();
  if (studentCookie) await server.post('/api/s/session', { token: studentCookie });
  return result;
}

/** Answers `correct` questions right, the rest wrong, then hands in. */
async function sit(index: number, correct: number): Promise<void> {
  server.clearCookies();
  await server.post('/api/s/session', { token: students[index]!.token });
  const started = (await server.post(`/api/s/tests/${testId}/start`)).body;

  let question = started.question;
  let answered = 0;
  while (question) {
    const full = await asTeacher(async () => {
      const all = (await server.get(`/api/admin/tests/${testId}/questions`)).body.questions;
      return all.find((q: { id: string }) => q.id === question.id);
    });
    const right = answered < correct;
    const given =
      full.payload.type === 'mcq_translation' || full.payload.type === 'mcq_definition'
        ? String(right ? full.payload.correctIndex : (full.payload.correctIndex + 1) % 4)
        : right
          ? full.payload.accepted[0]
          : 'definitely-not-the-answer';
    question = (
      await server.post(`/api/s/attempts/${started.attempt.id}/answers`, {
        questionId: question.id,
        given,
      })
    ).body.question;
    answered += 1;
  }
  await server.post(`/api/s/attempts/${started.attempt.id}/submit`);
}

beforeEach(async () => {
  server = await TestServer.start();
  await server.signInAsTeacher();
  classId = (await server.post('/api/admin/classes', { name: '9b' })).body.id;
  students = (
    await server.post(`/api/admin/classes/${classId}/students`, {
      names: 'Lena Berger\nJonas Hofer\nMia Falk',
    })
  ).body.added;

  testId = (await server.post('/api/admin/tests', { classId, title: 'Unit 3 — Lifeblood' })).body.id;
  await server.post(`/api/admin/tests/${testId}/words/paste`, { text: GLOSSARY });
  await server.patch(`/api/admin/tests/${testId}`, { targetCount: 4 });
  await server.post(`/api/admin/tests/${testId}/generate`);
  await server.post(`/api/admin/tests/${testId}/publish`);
  await server.post(`/api/admin/tests/${testId}/open`);
});
afterEach(async () => {
  await server.stop();
});

describe('downloading the marks', () => {
  it('says the same as the live board', async () => {
    await sit(0, 6); // every question right: past the target of 4
    await sit(1, 2);
    await asTeacher(() => server.post(`/api/admin/tests/${testId}/close`));

    const board = await asTeacher(() => server.get(`/api/admin/tests/${testId}/results`));
    const csv = await asTeacher(() => server.get(`/api/admin/tests/${testId}/results.csv`));
    const lines = (csv.body as string).trim().split('\r\n');

    expect(csv.status).toBe(200);
    // One heading, then every student in the class — the absent one included.
    expect(lines).toHaveLength(4);
    for (const row of board.body.rows) {
      const line = lines.find((l) => l.includes(row.studentName))!;
      expect(line).toBeTruthy();
      if (row.state !== 'not_started') expect(line).toContain(`"${row.percent}"`);
    }
  });

  it('writes the percentage as a number a markbook can add up', async () => {
    await sit(0, 6);
    await asTeacher(() => server.post(`/api/admin/tests/${testId}/close`));

    const csv = (await asTeacher(() => server.get(`/api/admin/tests/${testId}/results.csv`)))
      .body as string;
    const lena = csv.split('\r\n').find((line) => line.includes('Lena'))!;

    // 6 correct against a target of 4 is 150, and it is not written "150%".
    expect(lena).toContain('"150"');
    expect(lena).not.toContain('%');
  });

  // Somebody was away. An empty row says so; a nought would be a mark.
  it('leaves a student who never started blank rather than scoring them nought', async () => {
    await sit(0, 3);
    await asTeacher(() => server.post(`/api/admin/tests/${testId}/close`));

    const csv = (await asTeacher(() => server.get(`/api/admin/tests/${testId}/results.csv`)))
      .body as string;
    const absent = csv.split('\r\n').find((line) => line.includes('Mia'))!;

    expect(absent).toContain('"not started"');
    expect(absent).toContain('"";"";""');
  });

  it('is semicolon-separated, which is what a German Excel splits on', async () => {
    await sit(0, 3);
    const csv = (await asTeacher(() => server.get(`/api/admin/tests/${testId}/results.csv`)))
      .body as string;

    expect(csv).toContain('"Name";"Percent"');
    expect(csv).toContain('Berger');
  });

  it('is named after the class and the unit, not "download (3)"', async () => {
    await sit(0, 3);
    const res = await asTeacher(() => server.get(`/api/admin/tests/${testId}/results.csv`));
    expect(res.headers.get('content-disposition')).toContain('9b-Unit-3-Lifeblood-marks.csv');
  });

  it('is the teacher’s alone — a student asking gets nothing', async () => {
    await sit(0, 3);
    // Still signed in as Lena from sit().
    expect((await server.get(`/api/admin/tests/${testId}/results.csv`)).status).toBe(401);
  });
});

/**
 * The byte-order mark is checked here rather than over HTTP: `fetch().text()`
 * strips it, so a test that asked the server for the file could not see the
 * one character that decides whether "Bürde" arrives as "BÃ¼rde".
 */
describe('the file itself', () => {
  const test = { targetCount: 4 } as Parameters<typeof marksCsv>[0];
  const row = (over: Partial<Parameters<typeof marksCsv>[1][number]>) => ({
    studentId: 'id',
    studentName: 'Lena Berger',
    attemptId: 'a1',
    state: 'submitted' as const,
    reachedIndex: 6,
    correctCount: 6,
    percent: 150,
    secondsRemaining: 0,
    ...over,
  });

  it('starts with the byte-order mark a German Excel needs', () => {
    expect(marksCsv(test, [row({})]).startsWith('\uFEFF')).toBe(true);
  });

  it('ends with a newline, or Excel drops the last student', () => {
    expect(marksCsv(test, [row({})]).endsWith('\r\n')).toBe(true);
  });

  it('survives a name with a quotation mark in it', () => {
    expect(marksCsv(test, [row({ studentName: 'Mia "Mimi" Falk' })])).toContain(
      '"Mia ""Mimi"" Falk"',
    );
  });

  it('names the file after the class and the unit', () => {
    expect(marksFilename('9b', 'Unit 3 — Lifeblood')).toBe('9b-Unit-3-Lifeblood-marks.csv');
    expect(marksFilename('', '')).toBe('marks.csv');
  });
});
