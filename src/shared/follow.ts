import { normalizeWord } from './markdown';

/** How many target words a spoken word may skip ahead (tolerates recognizer drops). */
const LOOKAHEAD = 4;

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function wordsMatch(target: string, spoken: string): boolean {
  if (target === spoken) return true;
  if (target.length < 4 || spoken.length < 4) return false;
  return editDistanceAtMostOne(target, spoken) || target.startsWith(spoken) || spoken.startsWith(target);
}

/**
 * Whether reading is done. Recognizers often miss a final word (or don't know it), so after
 * a pause with at most one word left, that counts too — for anything longer than a few words.
 */
export function isComplete(targets: string[], cursor: number, afterPause: boolean): boolean {
  if (cursor >= targets.length) return true;
  return afterPause && targets.length > 3 && cursor >= targets.length - 1;
}

/**
 * Advance through `targets` from `cursor` using a transcript. Each spoken word may
 * match one of the next few targets; unmatched words (filler, misrecognitions) are ignored.
 * Returns the new cursor — the count of target words read so far.
 */
export function advance(targets: string[], cursor: number, transcript: string): number {
  for (const raw of transcript.split(/\s+/)) {
    const spoken = normalizeWord(raw);
    if (!spoken) continue;
    const end = Math.min(targets.length, cursor + LOOKAHEAD);
    for (let j = cursor; j < end; j++) {
      if (wordsMatch(targets[j], spoken)) {
        cursor = j + 1;
        break;
      }
    }
  }
  return cursor;
}

/** Words the highlight may run ahead of what the recognizer has confirmed. */
const MAX_LEAD = 2;
/** Assumed speaking pace until we've measured the reader's own. */
const DEFAULT_PACE_MS = 350;
/** How long a guess may go unconfirmed before we take it back. */
const ROLLBACK_MS = 1000;

/**
 * Hides recognizer latency. The recognizer only reports a word some hundreds of milliseconds
 * after it was said, so the highlight would trail the reader. This extrapolates from the reader's
 * measured pace to light the next word or two early. Whatever the recognizer confirms wins
 * (jumping forward if it's ahead of the guess); a guess it doesn't confirm in time is withdrawn.
 * It only guesses while the reader is evidently mid-flow, and never lights the final word.
 */
export class Predictor {
  private pace = DEFAULT_PACE_MS;
  private heard = 0;
  private shown = 0;
  private since = 0;
  private extendedAt = 0;
  private active = false;

  /** Report how many words the recognizer has confirmed so far. */
  observe(heard: number, now: number): void {
    if (heard <= this.heard) return;
    if (this.active) {
      const sample = (now - this.since) / (heard - this.heard);
      this.pace = 0.6 * this.pace + 0.4 * Math.min(800, Math.max(150, sample));
    }
    this.heard = heard;
    this.since = now;
    this.extendedAt = now; // The recognizer is alive, so give its guesses time to land.
    this.active = true;
    this.shown = Math.max(this.shown, heard);
  }

  /** How many words to show as read at `now`, for a document of `length` words. */
  at(now: number, length: number): number {
    this.shown = Math.max(this.shown, this.heard);
    if (!this.active) return this.shown;
    const want = Math.min(this.heard + Math.min(MAX_LEAD, Math.floor((now - this.since) / this.pace)), length - 1);
    if (want > this.shown) {
      this.shown = want;
      this.extendedAt = now;
    } else if (this.shown > this.heard && now - this.extendedAt > ROLLBACK_MS) {
      // Nothing confirmed our guess: the reader paused or went elsewhere. Resume from the truth.
      this.shown = this.heard;
      this.active = false;
    }
    return this.shown;
  }
}
