import { generate, parse, type Atrule, type Block, type CssNode, type Declaration, type Rule, type Selector } from 'css-tree';

/**
 * A document may style its own rendered body, never the application around it. Selectors are
 * rewritten to live under `.rendered` (the reading pane and every live-preview widget carry that
 * class), and only typographic and box properties are kept, so a note cannot move the toolbar,
 * hide the interface, or load a remote resource.
 */
const DOCUMENT_ROOT = '.rendered';

const ALLOWED_PROPERTIES = new Set([
  'background', 'background-color', 'background-image', 'background-repeat', 'background-position',
  'background-size', 'background-clip', 'background-origin', 'background-attachment',
  'border', 'border-collapse', 'border-spacing', 'border-radius',
  'border-style', 'border-width', 'border-color',
  'border-block', 'border-block-start', 'border-block-end', 'border-inline', 'border-inline-start',
  'border-inline-end', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'box-sizing', 'color', 'font', 'font-family', 'font-size', 'font-style', 'font-variant',
  'font-stretch', 'font-kerning', 'font-weight', 'height', 'min-height', 'max-height',
  'hyphens', 'letter-spacing', 'line-height', 'list-style', 'list-style-type', 'list-style-position',
  'margin', 'margin-block', 'margin-block-start', 'margin-block-end', 'margin-inline',
  'margin-inline-start', 'margin-inline-end', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'opacity', 'overflow-wrap', 'padding', 'padding-block', 'padding-block-start', 'padding-block-end',
  'padding-inline', 'padding-inline-start', 'padding-inline-end', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'tab-size', 'text-align', 'text-align-last', 'text-decoration',
  'text-decoration-color', 'text-decoration-line', 'text-decoration-style', 'text-decoration-thickness',
  'text-indent', 'text-shadow', 'text-transform', 'text-underline-offset', 'vertical-align',
  'white-space', 'width', 'min-width', 'max-width', 'word-break', 'word-spacing', 'word-wrap',
]);

// Values that reach outside the document: a remote resource, a script-like legacy syntax, or a
// backslash escape that would confuse the value grammar. `url(` and `image-set(` are refused whole.
const UNSAFE_VALUE = /url\s*\(|image-set\s*\(|expression\s*\(|javascript\s*:/i;

// Only leaves may appear in a selector: a relative selector (`> p`, `+ p`) would start matching
// the application's own siblings once it carries the `.rendered` prefix.
const RELATIVE_SELECTOR = /^[>+~]/;

function isSafeDeclaration(node: CssNode): node is Declaration {
  if (node.type !== 'Declaration') return false;
  if (node.property.startsWith('--')) return false;
  if (!ALLOWED_PROPERTIES.has(node.property.toLowerCase())) return false;
  const value = generate(node.value);
  return !UNSAFE_VALUE.test(value) && !value.includes('\\');
}

function declarationBlock(block: Block | null): string {
  if (!block) return '';
  const kept: string[] = [];
  for (const child of block.children) {
    if (isSafeDeclaration(child)) kept.push(generate(child));
  }
  return kept.length ? `{ ${kept.join('; ')} }` : '';
}

// A selector that already starts at the rendered root may keep its own spelling, but only while it
// stays inside the root: `.rendered ~ *` names the application's own siblings, so it is refused.
function startsAtRenderedRoot(selector: Selector): boolean {
  const first = selector.children.first;
  return first?.type === 'ClassSelector' && first.name === 'rendered';
}

// Only the first combinator matters: once the selector has moved into the root, `p ~ q` still
// selects inside it. A sibling or column combinator right after the root leaves it.
function leavesRenderedRoot(selector: Selector): boolean {
  for (const child of selector.children) {
    if (child.type === 'Combinator') return child.name === '~' || child.name === '+' || child.name === '||';
  }
  return false;
}

function scopeSelector(selector: Selector): string | null {
  let value = generate(selector).trim();
  // `body`, `html` and `:root` describe the page a note used to be rendered on; inside the app they
  // mean the rendered body itself, so they are replaced by the scope root rather than prefixed.
  while (/^(?::root|html|body)(?=$|[\s>+~.#:[,])/i.test(value)) {
    value = value.replace(/^(?::root|html|body)/i, '').trim();
  }
  if (!value) return DOCUMENT_ROOT;
  if (RELATIVE_SELECTOR.test(value)) return null;
  if (/^\.rendered(?![-\w])/.test(value) && startsAtRenderedRoot(selector)) {
    return leavesRenderedRoot(selector) ? null : value;
  }
  return `${DOCUMENT_ROOT} ${value}`;
}

function ruleCss(rule: Rule): string {
  if (rule.prelude.type !== 'SelectorList') return '';
  const selectors: string[] = [];
  for (const selector of rule.prelude.children) {
    const scoped = scopeSelector(selector as Selector);
    if (scoped) selectors.push(scoped);
  }
  const body = declarationBlock(rule.block);
  return selectors.length && body ? `${selectors.join(', ')} ${body}` : '';
}

function atruleCss(node: Atrule): string {
  // Media queries are the one conditional a note may carry; anything else (@import, @font-face,
  // @keyframes, @page) either loads, obfuscates or reaches outside the rendered body.
  if (node.name.toLowerCase() !== 'media' || !node.block) return '';
  const prelude = node.prelude ? generate(node.prelude) : '';
  const inner = renderNodes(node.block.children);
  return inner ? `@media ${prelude} { ${inner} }` : '';
}

function renderNodes(children: Iterable<CssNode>): string {
  const rules: string[] = [];
  for (const child of children) {
    if (child.type === 'Rule') rules.push(ruleCss(child));
    else if (child.type === 'Atrule') rules.push(atruleCss(child));
  }
  return rules.filter(Boolean).join('\n');
}

/** The stylesheet a document can safely carry, scoped to the rendered body. Empty when nothing is safe. */
export function sanitizeDocumentCss(css: string): string {
  let sheet: CssNode;
  try {
    sheet = parse(css, { positions: false });
  } catch {
    return '';
  }
  if (sheet.type !== 'StyleSheet') return '';
  return renderNodes(sheet.children);
}

/** The declaration list a `style` attribute can safely carry, or null when it would be empty. */
export function sanitizeInlineStyle(css: string): string | null {
  let list: CssNode;
  try {
    list = parse(css, { context: 'declarationList', positions: false });
  } catch {
    return null;
  }
  if (list.type !== 'DeclarationList') return null;
  const kept: string[] = [];
  for (const child of list.children) {
    if (isSafeDeclaration(child)) kept.push(generate(child));
  }
  return kept.length ? kept.join('; ') : null;
}
