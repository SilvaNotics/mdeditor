import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import type { Text } from '@codemirror/state';
import type { MarkdownConfig } from '@lezer/markdown';

const math: MarkdownConfig = {
  defineNodes: ['MathSpan'],
  parseInline: [{
    name: 'MathSpan',
    after: 'Escape',
    parse(context, next, start) {
      if (next !== 36) return -1;
      const length = context.char(start + 1) === 36 ? 2 : 1;
      const opening = start + length;
      if (context.char(opening) === 36) return -1;
      for (let end = opening; end < context.end; end++) {
        if (context.char(end) === 92) { end++; continue; }
        if (context.char(end) !== 36) continue;
        const closing = end;
        while (context.char(end + 1) === 36) end++;
        if (closing > opening && end - closing + 1 === length) {
          return context.addElement(context.elt('MathSpan', start, end + 1));
        }
      }
      return -1;
    },
  }],
};

const highlight: MarkdownConfig = {
  defineNodes: ['MarkSpan'],
  parseInline: [{
    name: 'MarkSpan',
    after: 'Escape',
    parse(context, next, start) {
      if (next !== 61 || context.char(start + 1) !== 61) return -1;
      const opening = start + 2;
      for (let end = opening; end < context.end; end++) {
        if (context.char(end) === 92) { end++; continue; }
        if (context.char(end) !== 61 || context.char(end + 1) !== 61) continue;
        if (end === opening) return -1;
        return context.addElement(context.elt('MarkSpan', start, end + 2));
      }
      return -1;
    },
  }],
};

export const markdownSupport = markdown({ base: markdownLanguage, extensions: [math, highlight], completeHTMLTags: false });

export interface Heading {
  from: number;
  level: number;
  label: string;
}

export function headingLevel(name: string): number {
  return Number(/^(?:ATX|Setext)Heading([1-6])$/.exec(name)?.[1] ?? 0);
}

export function collectHeadings(document: Text): Heading[] {
  const text = document.toString();
  const headings: Heading[] = [];
  markdownSupport.language.parser.parse(text).iterate({ enter({ name, from, to, node }) {
    const level = headingLevel(name);
    if (!level) return;
    const withoutMarkup: string[] = [];
    let start = from;
    node.cursor().iterate((part) => {
      if (part.name !== 'HeaderMark' && part.name !== 'EmphasisMark' && part.name !== 'StrikethroughMark'
          && part.name !== 'QuoteMark' && part.name !== 'CodeMark' && part.name !== 'LinkMark'
          && part.name !== 'LinkLabel' && part.name !== 'LinkTitle'
          && !(part.name === 'URL' && ['Link', 'Image'].includes(part.node.parent?.name ?? ''))) return;
      withoutMarkup.push(text.slice(start, part.from));
      start = part.to;
      return false;
    });
    withoutMarkup.push(text.slice(start, to));
    headings.push({ from, level, label: withoutMarkup.join('').replace(/\s+/g, ' ').trim() });
    return false;
  } });
  return headings;
}
