import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { markdownSupport } from './markdown-structure';

type Definition = { label: string; from: number; to: number; contentFrom: number; source: string };
export type FootnoteReference = { from: number; to: number; number: number; id: string; target: string };
const definitionStart = /^ {0,3}\[\^([^\s\[\]]{1,75})\]:/;
const labelKey = (label: string) => label.toUpperCase();

/** Locate source spans; md4c still owns rendering and numbering the note bodies. */
export function footnotes(state: EditorState) {
  const definitions: Definition[] = [];
  syntaxTree(state).iterate({ enter({ name, node, from, to }) {
    if (name !== 'Paragraph' && name !== 'LinkReference') return;
    if (definitions.some((definition) => from >= definition.from && to <= definition.to)) return false;
    if (!definitionStart.test(state.sliceDoc(from, state.doc.lineAt(from).to))) return;
    // Lezer may read `[^a]: word` as a normal link definition and put the next line in a
    // separate Paragraph. md4c consumes both as one footnote paragraph until a blank/block.
    for (let next = node.nextSibling; next;) {
      if (next.name === 'QuoteMark') { next = next.nextSibling; continue; }
      if ((next.name !== 'Paragraph' && next.name !== 'LinkReference') || !/^\n[ >\t]*$/.test(state.sliceDoc(to, next.from))) break;
      to = next.to;
      next = next.nextSibling;
    }
    let current: Definition | undefined;
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
      const line = state.doc.line(n);
      const offset = n === state.doc.lineAt(from).number ? from - line.from : /^(?:[ \t]*>[ \t]?)*[ \t]*/.exec(line.text)![0].length;
      const text = line.text.slice(offset);
      const match = definitionStart.exec(text);
      if (match) {
        const content = match[0].length + /^[ \t]*/.exec(text.slice(match[0].length))![0].length;
        current = { label: match[1]!, from: line.from, to: line.to, contentFrom: line.from + offset + content, source: text };
        definitions.push(current);
      } else if (current) { current.to = line.to; current.source += '\n' + text; }
    }
    return false;
  } });
  const labels = new Set(definitions.map(({ label }) => labelKey(label)));
  const numbering = new Map<string, { number: number; count: number }>();
  const number = (label: string) => {
    const key = labelKey(label);
    let entry = numbering.get(key);
    if (!entry) { entry = { number: numbering.size + 1, count: 0 }; numbering.set(key, entry); }
    entry.count++;
    return entry;
  };
  const references: FootnoteReference[] = [];
  syntaxTree(state).iterate({ enter({ name, from, to }) {
    if (definitions.some((definition) => from >= definition.from && to <= definition.to)) return false;
    if (name !== 'FootnoteReference') return;
    const match = /^\[\^([^\s\[\]]{1,75})\]$/.exec(state.sliceDoc(from, to));
    if (!match || !labels.has(labelKey(match[1]!))) return;
    const entry = number(match[1]!);
    references.push({ from, to, number: entry.number, id: `fnref-${entry.number}-${entry.count}`, target: `fn-${entry.number}` });
    return false;
  } });
  // md4c numbers direct references first, then discovers additional references while rendering
  // each note body. Keep that same queue so clicking any rendered note edits its real definition.
  const numberedDefinitions: { number: number; definition: Definition }[] = [];
  for (const [key, entry] of numbering) {
    const definition = definitions.find(({ label }) => labelKey(label) === key)!;
    numberedDefinitions.push({ number: entry.number, definition });
    const body = definition.source.slice(definition.source.indexOf(']:') + 2);
    markdownSupport.language.parser.parse(body).iterate({ enter({ name, from, to }) {
      if (name !== 'FootnoteReference') return;
      const match = /^\[\^([^\s\[\]]{1,75})\]$/.exec(body.slice(from, to));
      if (match && labels.has(labelKey(match[1]!))) number(match[1]!);
    } });
  }
  return { definitions, references, numberedDefinitions };
}

/** Scroll the pane only: browser anchor navigation would also move the application frame. */
export function scrollToFootnote(root: HTMLElement, scroller: HTMLElement, id: string) {
  if (!/^(?:fn-[1-9]\d*|fnref-[1-9]\d*-[1-9]\d*)$/.test(id)) return false;
  const target = root.querySelector<HTMLElement>(`[id="${id}"]`);
  if (!target) return false;
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24;
  target.focus({ preventScroll: true });
  return true;
}
