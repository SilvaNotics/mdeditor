import type { Text } from '@codemirror/state';

/** Where the `[ ]`/`[x]` character of a task item sits. */
export type TaskMarker = { from: number; to: number };

// A marker can follow any list bullet or number, and lists may be nested inside quotes.
const taskLine = /^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\]/;
const fenceLine = /^[ \t]*(?:>[ \t]*)*(?:`{3,}|~{3,})/;

/**
 * Positions of the task markers the preview renders, in document order.
 *
 * A fenced block may well contain the text of a checklist, but it is code and the preview keeps
 * it as text, so the scan skips fenced blocks to stay aligned with the rendered checkboxes.
 */
export function taskMarkers(document: Text): TaskMarker[] {
  const markers: TaskMarker[] = [];
  let fenced = false;
  for (let index = 1; index <= document.lines; index += 1) {
    const line = document.line(index);
    if (fenceLine.test(line.text)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = taskLine.exec(line.text);
    // The match ends with `[x]`, so the character sits two places before its end.
    if (match) markers.push({ from: line.from + match[0].length - 2, to: line.from + match[0].length - 1 });
  }
  return markers;
}

/** The change that flips the task at `index`, or null when there is no such task. */
export function taskToggle(document: Text, index: number): { from: number; to: number; insert: string } | null {
  const marker = taskMarkers(document)[index];
  if (!marker) return null;
  const current = document.sliceString(marker.from, marker.to);
  return { from: marker.from, to: marker.to, insert: current === ' ' ? 'x' : ' ' };
}
