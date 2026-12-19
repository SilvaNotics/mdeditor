import { syntaxTree } from '@codemirror/language';
import { EditorSelection, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { headingLevel } from './markdown-structure';
import { footnotes, scrollToFootnote, type FootnoteReference } from './footnotes';

export type RenderMarkup = (text: string, signal: AbortSignal) => Promise<DocumentFragment>;

const pendingJumps = new WeakMap<EditorView, { id: string; doc: EditorState['doc'] }>();
function finishFootnoteJump(view: EditorView) {
  view.requestMeasure({ read: () => null, write: () => {
    const pending = pendingJumps.get(view);
    if (!pending) return;
    if (pending.doc !== view.state.doc || scrollToFootnote(view.dom, view.scrollDOM, pending.id)) pendingJumps.delete(view);
  } });
}

export function jumpToLiveFootnote(view: EditorView, id: string) {
  if (scrollToFootnote(view.dom, view.scrollDOM, id)) return;
  const notes = footnotes(view.state);
  const reference = notes.references.find((item) => item.id === id);
  if (!reference && !notes.references.some((item) => item.target === id)) return;
  pendingJumps.set(view, { id, doc: view.state.doc });
  view.dispatch({ effects: EditorView.scrollIntoView(reference?.from ?? view.state.doc.length, { y: reference ? 'start' : 'end' }) });
  finishFootnoteJump(view);
}

class FootnoteWidget extends WidgetType {
  constructor(readonly reference: FootnoteReference) { super(); }
  eq(other: FootnoteWidget) { return this.reference.id === other.reference.id && this.reference.target === other.reference.target; }
  toDOM(view: EditorView) {
    const sup = document.createElement('sup');
    sup.className = 'footnote-ref';
    const anchor = document.createElement('a');
    anchor.id = this.reference.id;
    anchor.dataset.footnoteTarget = this.reference.target;
    anchor.textContent = String(this.reference.number);
    anchor.setAttribute('role', 'link');
    anchor.tabIndex = 0;
    sup.append(anchor);
    if (pendingJumps.has(view)) finishFootnoteJump(view);
    return sup;
  }
}

class FootnotesWidget extends WidgetType {
  private readonly controllers = new WeakMap<HTMLElement, AbortController>();
  constructor(readonly source: string, readonly render: RenderMarkup,
    readonly definitions: ReturnType<typeof footnotes>['numberedDefinitions']) { super(); }
  eq(other: FootnotesWidget) {
    return this.source === other.source && this.render === other.render
      && this.definitions.length === other.definitions.length
      && this.definitions.every((item, index) => item.definition.contentFrom === other.definitions[index]?.definition.contentFrom);
  }
  toDOM(view: EditorView) {
    const container = document.createElement('div');
    container.className = 'rendered live-widget live-widget-block live-footnotes';
    container.addEventListener('click', (event) => {
      if (!(event.target instanceof Element) || event.target.closest('a[data-footnote-target], a[data-href], .code-block-tools')) return;
      const note = event.target.closest('.footnotes > ol > li');
      const number = Number(note?.id.slice(3));
      const target = this.definitions.find((item) => item.number === number)?.definition;
      if (!target) return;
      view.dispatch({ selection: EditorSelection.cursor(target.contentFrom), scrollIntoView: true });
      view.focus();
    });
    const controller = new AbortController();
    this.controllers.set(container, controller);
    void this.render(this.source, controller.signal).then((content) => {
      if (controller.signal.aborted) return;
      const section = content.querySelector('.footnotes');
      if (section) container.replaceChildren(section);
      view.requestMeasure();
      finishFootnoteJump(view);
    }).catch(() => { /* Definitions remain available by placing the caret in their source. */ });
    return container;
  }
  destroy(container: HTMLElement) { this.controllers.get(container)?.abort(); }
}

class MarkerWidget extends WidgetType {
  constructor(readonly marker: string) { super(); }
  eq(widget: MarkerWidget) { return this.marker === widget.marker; }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'live-marker';
    span.textContent = this.marker;
    return span;
  }
}

class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly from: number) { super(); }
  eq(widget: TaskWidget) { return widget.checked === this.checked && widget.from === this.from; }

  toDOM(view: EditorView) {
    const box: HTMLInputElement = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'live-task';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Completed task' : 'Open task');
    box.addEventListener('mousedown', (event) => event.preventDefault());
    box.addEventListener('click', (event) => {
      event.preventDefault();
      // The marker spans `[x]`, so the character inside the brackets is one place in.
      view.dispatch({ changes: { from: this.from + 1, to: this.from + 2, insert: this.checked ? ' ' : 'x' } });
      view.focus();
    });
    return box;
  }
}

class RichWidget extends WidgetType {
  private readonly controllers = new WeakMap<HTMLElement, AbortController>();

  constructor(readonly source: string, readonly block: boolean, readonly render: RenderMarkup,
    readonly before = '', readonly after = '') { super(); }
  eq(widget: RichWidget) {
    return widget.source === this.source && widget.block === this.block && widget.render === this.render
      && widget.before === this.before && widget.after === this.after;
  }

  toDOM(view: EditorView) {
    const container: HTMLElement = document.createElement(this.block ? 'div' : 'span');
    container.className = `rendered live-widget${this.block ? ' live-widget-block' : ''}`;
    container.textContent = this.source;
    container.title = 'Click to edit Markdown';
    // The caret only moves on a real click. Moving it on mousedown swapped the widget for its source
    // the moment the horizontal scrollbar of a wide code block or table was grabbed, so the bar could
    // never be dragged; a drag produces no click, while clicking the text still enters the source.
    container.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('.code-block-tools, a[data-href], a[data-footnote-target], summary')) return;
      const position = view.posAtDOM(container);
      view.dispatch({ selection: EditorSelection.cursor(position), scrollIntoView: true });
      view.focus();
    });
    const controller = new AbortController();
    this.controllers.set(container, controller);
    const { signal } = controller;
    void this.render(this.before + this.source + this.after, signal).then((content) => {
      if (signal.aborted) return;
      if (this.before) content.firstElementChild?.remove();
      if (this.after) content.querySelector('.footnotes')?.remove();
      const child = content.firstElementChild;
      if (!this.block && content.childElementCount === 1 && child?.tagName === 'P') {
        container.replaceChildren(...Array.from(child.childNodes));
      } else {
        container.replaceChildren(content);
      }
      view.requestMeasure();
    }).catch(() => { /* Keep the editable source representation if rendering fails. */ });
    container.addEventListener('load', () => view.requestMeasure(), true);
    return container;
  }

  destroy(container: HTMLElement) { this.controllers.get(container)?.abort(); }
}

const inlineStyles: Record<string, string> = {
  Emphasis: 'em', StrongEmphasis: 'strong', Strikethrough: 'del', InlineCode: 'code',
  Link: 'link', Autolink: 'link',
};
const inlineMarks = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark', 'QuoteMark', 'EscapeMark']);
const blockWidgets = new Set(['Table', 'FencedCode', 'CodeBlock', 'HorizontalRule', 'HTMLBlock', 'CommentBlock']);
const inlineHtml = new Set(['HTMLTag', 'Comment', 'ProcessingInstruction']);

function hasInlineHtml(node: SyntaxNode) {
  let found = false;
  node.cursor().iterate((child) => {
    if (found) return false;
    found = inlineHtml.has(child.name);
    if (found) return false;
  });
  return found;
}

export function liveDecorations(state: EditorState, render: RenderMarkup): DecorationSet {
  const decorations: Range<Decoration>[] = [];
  const notes = footnotes(state);
  const references = new Map(notes.references.map((reference) => [reference.from, reference]));
  // Bullets are decided after the walk: a task item shows a checkbox instead of a bullet, so the
  // list mark has to wait until its line is known to carry a task marker.
  const bullets: { from: number; to: number; line: number }[] = [];
  const taskLines = new Set<number>();
  const editingLines = state.selection.ranges.map(({ from, to }) => ({
    from: state.doc.lineAt(from).from, to: state.doc.lineAt(to).to,
  }));
  const editing = (from: number, to: number) => editingLines.some((line) => from <= line.to && to >= line.from);
  const editingNotes = notes.definitions.some(({ from, to }) => editing(from, to));
  const hide = (from: number, to: number) => {
    if (from < to) decorations.push(Decoration.replace({}).range(from, to));
  };
  const mark = (from: number, to: number, name: string, attributes?: Record<string, string>) => {
    if (from < to) decorations.push(Decoration.mark({ class: `live-${name}`, attributes }).range(from, to));
  };
  const line = (from: number, name: string) => {
    decorations.push(Decoration.line({ class: `live-${name}` }).range(state.doc.lineAt(from).from));
  };
  const marker = (from: number, to: number, value: string) => {
    decorations.push(Decoration.replace({ widget: new MarkerWidget(value) }).range(from, to));
  };
  const rich = (from: number, to: number, block: boolean) => {
    const hasNotes = notes.references.some((reference) => reference.from >= from && reference.to <= to);
    const preceding = hasNotes ? notes.references.filter((reference) => reference.from < from).map(({ from, to }) => state.sliceDoc(from, to)).join(' ') : '';
    const definitions = hasNotes ? '\n\n' + notes.definitions.map(({ source }) => source).join('\n') : '';
    decorations.push(Decoration.replace({ widget: new RichWidget(state.sliceDoc(from, to), block, render,
      preceding ? preceding + '\n\n' : '', definitions), block }).range(from, to));
  };

  syntaxTree(state).iterate({ enter({ name, node, from, to }) {
    const definition = notes.definitions.find((item) => from >= item.from && from < item.to);
    if (definition && (to <= definition.to || name === 'Paragraph' || name === 'LinkReference')) return false;
    const reference = references.get(from);
    if (name === 'FootnoteReference' && reference) {
      if (!state.selection.ranges.some((range) => range.from >= from && range.from < to || range.to > from && range.to <= to || range.from < from && range.to > to)) {
        decorations.push(Decoration.replace({ widget: new FootnoteWidget(reference) }).range(from, to));
      }
      return false;
    }
    const active = editing(from, to);
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to);
    const fullLines = (first.from === from || !state.sliceDoc(first.from, from).trim()) && last.to === to;
    if (blockWidgets.has(name)) {
      if (!active && fullLines && node.parent?.type.isTop) rich(first.from, to, true);
      else if (name === 'FencedCode' || name === 'CodeBlock') {
        for (let number = first.number; number <= last.number; number++) line(state.doc.line(number).from, 'code-line');
      }
      return false;
    }
    if (name === 'Image' || name === 'MathSpan' || name === 'MarkSpan') {
      if (!active) {
        if (fullLines && node.parent?.parent?.type.isTop) rich(first.from, to, true);
        else if (first.number === last.number) rich(from, to, false);
      }
      return false;
    }
    const heading = headingLevel(name);
    if (!active && (heading || name === 'Paragraph') && hasInlineHtml(node)) {
      if (fullLines && node.parent?.type.isTop && (heading || first.number !== last.number)) {
        rich(first.from, to, true);
        return false;
      }
      if (!heading && first.number === last.number) {
        rich(from, to, false);
        return false;
      }
    }
    if (heading) {
      const underline = name.startsWith('Setext');
      for (let n = first.number; n <= last.number - Number(underline); n++) {
        line(state.doc.line(n).from, `heading-${heading}`);
      }
      if (!active && underline) {
        if (fullLines && node.parent?.type.isTop) {
          // Preserve the styled text above while collapsing its otherwise empty syntax line.
          decorations.push(Decoration.replace({ block: true }).range(last.from, last.to));
        } else {
          line(last.from, 'syntax');
        }
      }
    }
    if (name === 'HeaderMark' && !editing(node.parent!.from, node.parent!.to)) {
      const prefix = from === node.parent!.from;
      const whitespace = prefix ? /^[ \t]+/.exec(state.sliceDoc(to, first.to))?.[0].length ?? 0 : 0;
      if (prefix || !node.parent!.name.startsWith('Setext')) hide(from, to + whitespace);
      return false;
    }
    if (name === 'Link' || name === 'Autolink') {
      // An unresolved footnote is literal text, not an ordinary reference link.
      if (name === 'Link' && /^\[\^[^\]]+\]$/.test(state.sliceDoc(from, to))) return false;
      // The URL is only carried as data so the editor never navigates. A rendered link (its
      // Markdown delimiters are hidden) opens on a plain click like the Reading preview; while
      // the caret is on the line it is being edited and keeps the Ctrl/Cmd modifier.
      const target = name === 'Autolink' ? state.sliceDoc(from, to).replace(/^<|>$/g, '')
        : state.sliceDoc(node.getChild('URL')?.from ?? from, node.getChild('URL')?.to ?? from);
      const attributes: Record<string, string> = {};
      if (target) attributes['data-href'] = target;
      if (target && !active) attributes['data-rendered'] = 'true';
      mark(from, to, 'link', target ? attributes : undefined);
      if (!active) {
        const delimiters = node.getChildren('LinkMark');
        const [opening, closing] = delimiters;
        if (opening) hide(from, opening.to);
        if (closing) hide(closing.from, to);
        if (name === 'Autolink') return false;
      }
    } else if (inlineStyles[name]) {
      mark(from, to, inlineStyles[name]);
    }
    if (name === 'LinkMark' || name === 'LinkLabel' || name === 'LinkTitle' || name === 'URL') {
      // The surrounding link owns its delimiters. No additional replacements here.
      return false;
    }
    if (name === 'QuoteMark') line(from, 'quote');
    if (!active && inlineMarks.has(name) && first.number === last.number) hide(from, to);
    if (!active && name === 'ListMark' && /^[*+-]$/.test(state.sliceDoc(from, to))) {
      bullets.push({ from, to, line: first.number });
    }
    if (!active && name === 'TaskMarker') {
      taskLines.add(first.number);
      // A real checkbox so a task can be ticked without leaving the live preview.
      decorations.push(Decoration.replace({ widget: new TaskWidget(/x/i.test(state.sliceDoc(from, to)), from) }).range(from, to));
    }
  } });
  for (const definition of notes.definitions) {
    if (!editingNotes) decorations.push(Decoration.replace({ block: true }).range(definition.from, definition.to));
  }
  if (notes.references.length && !editingNotes) {
    const source = notes.references.map(({ from, to }) => state.sliceDoc(from, to)).join(' ') + '\n\n'
      + notes.definitions.map(({ source }) => source).join('\n');
    decorations.push(Decoration.widget({ widget: new FootnotesWidget(source, render, notes.numberedDefinitions), block: true, side: 1 }).range(state.doc.length));
  }
  for (const bullet of bullets) {
    if (taskLines.has(bullet.line)) {
      // A task shows a checkbox where the bullet would be, so the list mark and the space after it
      // are hidden rather than replaced: skipping the bullet left the literal "-" before the box.
      let to = bullet.to;
      while (to < state.doc.length && /[ \t]/.test(state.doc.sliceString(to, to + 1))) to++;
      hide(bullet.from, to);
      continue;
    }
    marker(bullet.from, bullet.to, '•');
  }
  return Decoration.set(decorations, true);
}

function selectedLines(state: EditorState) {
  const lines = state.selection.ranges
    .map(({ from, to }) => `${state.doc.lineAt(from).number}:${state.doc.lineAt(to).number}`)
    .join(',');
  const activeReferences = footnotes(state).references.filter(({ from, to }) => state.selection.ranges.some((range) =>
    range.from >= from && range.from < to || range.to > from && range.to <= to || range.from < from && range.to > to));
  return lines + ':' + activeReferences.map(({ id }) => id).join(',');
}

export function livePreview(render: RenderMarkup) {
  return StateField.define({
    create: (state) => liveDecorations(state, render),
    update(previous, transaction): DecorationSet {
      const before = transaction.startState;
      const after = transaction.state;
      if (transaction.docChanged || syntaxTree(before) !== syntaxTree(after)) {
        return liveDecorations(after, render);
      }
      // Decorations depend on the syntax tree and on the lines the selection covers, not on the exact
      // cursor position, so typing or moving within the same line reuses the previous set.
      if (transaction.selection && selectedLines(before) !== selectedLines(after)) {
        return liveDecorations(after, render);
      }
      return previous;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}
