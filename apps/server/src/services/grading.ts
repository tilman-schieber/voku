import { acceptedAnswers, correctAnswerText, isMultipleChoice, type QuestionPayload } from '@voku/shared';

/**
 * Grading is strict: spelling counts, and a near miss scores zero.
 *
 * The distance calculation below is *not* used to award marks. It only decides
 * whether the feedback reads "Almost — receive" instead of a bare "receive", so
 * a student who nearly had it sees the correct form rather than just a red flash.
 * Anything that softens the mark itself belongs in the teacher's bulk-regrade
 * panel, where it is a deliberate decision rather than a silent tolerance.
 */

const LEADING_EN = /^(?:to|the|a|an)\s+/;
const LEADING_DE = /^(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|sich)\s+/;

/**
 * The stand-ins a word list writes where a sentence would have a real object:
 * "to justify sth", "jdn/etw bedrängen". They say what kind of word goes there,
 * not which one, and a student writing the word out has answered the question
 * — so they are taken off both sides before the comparison. A list writes them
 * a dozen ways, hence the alternatives.
 */
const PLACEHOLDERS =
  /\b(?:sth|sth\.|sb|sb\.|s\.o\.|s\.th\.|somebody|someone|something|jdn|jdm|jds|jmdn|jmdm|jmd|jemanden|jemandem|jemandes|etw|etw\.|etwas)\b/g;

/** "sb/sth", "jdn/etw" and the like collapse once their parts have gone. */
const LEFTOVER_SLASHES = /\s*\/\s*/g;

/**
 * Everything that should not decide right from wrong: case, surrounding
 * punctuation, doubled spaces, the article or infinitive marker a student may
 * or may not have bothered to type, and the placeholders a word list uses for
 * an object the sentence would fill in.
 *
 * None of this softens spelling, which is the decision this app is built on.
 * It removes furniture that belongs to the list rather than to the language:
 * nobody learns anything by remembering whether the entry said "sth" or "sb".
 */
export function normalise(text: string): string {
  let out = text
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  // Strip punctuation only from the ends, so "well-being" survives intact.
  out = out.replace(/^[\p{P}\p{S}]+/gu, '').replace(/[\p{P}\p{S}]+$/gu, '').trim();

  out = out.replace(LEADING_EN, '').replace(LEADING_DE, '').trim();

  // Only if something is left: "something" and "etwas" are also real answers,
  // and an empty string would match every other empty one.
  const withoutPlaceholders = out
    .replace(PLACEHOLDERS, ' ')
    .replace(LEFTOVER_SLASHES, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // The marker can sit in front of the verb too: "sth to justify".
    .replace(LEADING_EN, '')
    .trim();
  if (withoutPlaceholders) out = withoutPlaceholders;

  return out;
}

/**
 * Optimal string alignment distance — Levenshtein plus adjacent transposition.
 * The transposition case is the whole reason: "recieve" for "receive" is two
 * substitutions to plain Levenshtein but one swap to a human, and it is the
 * single most common misspelling German learners produce.
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev2: number[] = [];
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr: number[] = new Array(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prev2[j - 2]! + 1);
      }
      curr[j] = value;
    }
    prev2 = prev;
    prev = curr;
    curr = new Array(b.length + 1);
  }
  return prev[b.length]!;
}

/** Long enough that one slip is a typo rather than a different word. */
const MIN_LENGTH_FOR_ALMOST = 5;

export function isAlmost(given: string, correct: string): boolean {
  const g = normalise(given);
  const c = normalise(correct);
  if (!g || g === c) return false;
  if (c.length < MIN_LENGTH_FOR_ALMOST) return false;
  return editDistance(g, c) === 1;
}

export interface Grade {
  correct: boolean;
  /** Wrong, but only just — drives the "Almost — receive" hint. */
  almost: boolean;
  correctAnswer: string;
}

export function gradeAnswer(payload: QuestionPayload, given: string): Grade {
  const correctAnswer = correctAnswerText(payload);

  if (isMultipleChoice(payload)) {
    const chosen = Number.parseInt(given, 10);
    return {
      correct: Number.isInteger(chosen) && chosen === payload.correctIndex,
      almost: false,
      correctAnswer,
    };
  }

  const accepted = acceptedAnswers(payload) ?? [];
  const normalisedGiven = normalise(given);
  if (!normalisedGiven) return { correct: false, almost: false, correctAnswer };

  const correct = accepted.some((answer) => normalise(answer) === normalisedGiven);
  if (correct) return { correct: true, almost: false, correctAnswer };

  return {
    correct: false,
    almost: accepted.some((answer) => isAlmost(given, answer)),
    correctAnswer,
  };
}
