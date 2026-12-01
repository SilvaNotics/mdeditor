import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

/** Where the `[ ]`/`[x]` character of a task item sits. */
export type TaskMarker = { from: number; to: number };

/**
 * Positions of the task markers the preview renders, in document order.
 *
 * The reading pane builds its checkboxes from the C renderer, but this list is built from the
 * editor's Markdown tree. Both parsers have to agree on what a task is, and a line scan does not:
 * a checklist indented into a code block looks exactly like a task to a regular expression while
 * both parsers keep it as code, which used to shift every following checkbox by one and toggle the
 * wrong line. Walking the tree keeps the two in step, because the tree already knows about code
 * blocks, quotes and every fence flavour.
 *
 * The tree is finished first: a state only parses for a fixed budget, and a half parsed document
 * would silently drop the tasks near its end.
 */
export function taskMarkers(state: EditorState): TaskMarker[] {
  const finished = ensureSyntaxTree(state, state.doc.length, 5000);
  if (!finished) return [];
  const markers: TaskMarker[] = [];
  finished.iterate({
    enter(node) {
      // The marker spans `[ ]`, `[x]` or `[X]`, so the box character is one place in.
      if (node.name === 'TaskMarker') markers.push({ from: node.from + 1, to: node.from + 2 });
    },
  });
  return markers;
}

/** The change that flips the task at `index`, or null when there is no such task. */
export function taskToggle(state: EditorState, index: number): { from: number; to: number; insert: string } | null {
  const marker = taskMarkers(state)[index];
  if (!marker) return null;
  const current = state.sliceDoc(marker.from, marker.to);
  return { from: marker.from, to: marker.to, insert: current === ' ' ? 'x' : ' ' };
}
