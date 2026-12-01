import {
  codeFolding, ensureSyntaxTree, foldEffect, foldedRanges, foldService, syntaxTree, unfoldEffect,
} from '@codemirror/language';
import type { EditorState, Range } from '@codemirror/state';
import {
  Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate,
} from '@codemirror/view';
import { headingLevel } from './markdown-structure';

/** A heading together with the lines its arrow hides. */
export interface Section {
  /** Start of the heading line, where the toggle sits. */
  line: number;
  /** End of the heading line, where the folded text begins. */
  from: number;
  /** End of the last non-blank line of the section. */
  to: number;
  level: number;
}

/**
 * Sections for every heading, in document order.
 *
 * A section runs from the end of its heading line to the last non-blank line before the next
 * heading of the same or a higher level, so folding `## A` keeps `### A.1` and everything else
 * written under it inside the fold. Trailing blank lines are left out: they read as the gap between
 * sections and would otherwise leave a stray empty line under a collapsed heading.
 */
export function sections(state: EditorState): Section[] {
  const parsed = syntaxTree(state);
  const tree = parsed.length >= state.doc.length ? parsed : ensureSyntaxTree(state, state.doc.length, 250) ?? parsed;
  const headings: { from: number; level: number }[] = [];
  tree.iterate({
    enter(node) {
      const level = headingLevel(node.name);
      if (!level) return;
      headings.push({ from: node.from, level });
      return false;
    },
  });
  return headings.map((heading, index) => {
    const line = state.doc.lineAt(heading.from);
    const next = headings.slice(index + 1).find((candidate) => candidate.level <= heading.level);
    const last = next ? state.doc.lineAt(next.from).number - 1 : state.doc.lines;
    return { line: line.from, from: line.to, to: lastContent(state, line.number, last), level: heading.level };
  });
}

function lastContent(state: EditorState, first: number, last: number) {
  let number = last;
  while (number > first && !state.doc.line(number).text.trim()) number -= 1;
  return number <= first ? state.doc.line(first).to : state.doc.line(number).to;
}

/** The section whose heading starts at `lineFrom`, when it has anything to hide. */
export function sectionAt(state: EditorState, lineFrom: number) {
  return sections(state).find((section) => section.line === lineFrom && section.to > section.from) ?? null;
}

class FoldToggle extends WidgetType {
  constructor(readonly section: Section, readonly folded: boolean) { super(); }
  eq(other: FoldToggle) {
    return other.folded === this.folded && other.section.from === this.section.from
      && other.section.to === this.section.to;
  }

  toDOM(view: EditorView) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cm-fold-toggle';
    button.textContent = this.folded ? '▸' : '▾';
    button.title = this.folded ? 'Expand section' : 'Collapse section';
    button.setAttribute('aria-expanded', String(!this.folded));
    // Pressing the arrow must not move the cursor into the heading.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      const range = { from: this.section.from, to: this.section.to };
      view.dispatch({ effects: this.folded ? unfoldEffect.of(range) : foldEffect.of(range) });
      view.focus();
    });
    return button;
  }
}

function toggles(view: EditorView): DecorationSet {
  const decorations: Range<Decoration>[] = [];
  const folded = foldedRanges(view.state);
  for (const section of sections(view.state)) {
    if (section.to <= section.from) continue;
    if (!view.visibleRanges.some(({ from, to }) => section.line >= from && section.line <= to)) continue;
    let isFolded = false;
    folded.between(section.from, section.to, () => {
      isFolded = true;
      return false;
    });
    decorations.push(Decoration.widget({ widget: new FoldToggle(section, isFolded), side: -1 }).range(section.line));
  }
  return Decoration.set(decorations, true);
}

const headingToggles = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = toggles(view); }
  update(update: ViewUpdate) {
    const toggled = update.transactions.some((transaction) => transaction.effects.some((effect) =>
      effect.is(foldEffect) || effect.is(unfoldEffect)));
    if (update.docChanged || update.viewportChanged || toggled) this.decorations = toggles(update.view);
  }
}, { decorations: (plugin) => plugin.decorations });

/** A fold arrow beside every heading, plus the placeholder a collapsed section shows. */
export function headingFolding() {
  return [
    foldService.of((state, lineStart) => {
      const section = sectionAt(state, lineStart);
      return section ? { from: section.from, to: section.to } : null;
    }),
    codeFolding(),
    headingToggles,
  ];
}
