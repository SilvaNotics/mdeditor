// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { sanitizeDocumentCss, sanitizeInlineStyle } from './document-css';

test('scopes document selectors to the rendered body', () => {
  expect(sanitizeDocumentCss('p { color: #333 }')).toBe('.rendered p { color:#333 }');
  expect(sanitizeDocumentCss('h1, h2 { color: teal }')).toBe('.rendered h1, .rendered h2 { color:teal }');
  // A note written for a standalone page still styles its own body, never the application's.
  expect(sanitizeDocumentCss('body { color: red }')).toBe('.rendered { color:red }');
  expect(sanitizeDocumentCss('html body p { color: red }')).toBe('.rendered p { color:red }');
  expect(sanitizeDocumentCss('.rendered p { color: red }')).toBe('.rendered p { color:red }');
});

test('a selector that starts at the rendered root cannot leave it sideways', () => {
  // `.rendered` is the reading article and the live-preview widget. A sibling combinator would
  // style the application around it (toolbar, editor lines, side panels), so it is refused.
  expect(sanitizeDocumentCss('.rendered ~ * { opacity: 0 }')).toBe('');
  expect(sanitizeDocumentCss('.rendered + .shell { opacity: 0 }')).toBe('');
  expect(sanitizeDocumentCss('.rendered.foo ~ p { color: red }')).toBe('');
  // Inside the root the same combinator is ordinary descendant matching and stays.
  expect(sanitizeDocumentCss('.rendered p ~ q { color: red }')).toBe('.rendered p~q { color:red }');
  expect(sanitizeDocumentCss('.rendered > p { color: red }')).toBe('.rendered>p { color:red }');
});

test('drops at-rules, properties and values that could leave the document', () => {
  const css = sanitizeDocumentCss(
    '@import url("https://example.com/a.css");' +
    '@font-face { font-family: Evil }' +
    'p { position: fixed; display: none; color: teal; background: url(https://example.com/a.png) }' +
    'a { color: red }' +
    'li { margin: 0 0 0 2px !important }',
  );
  expect(css).toBe('.rendered p { color:teal }\n.rendered a { color:red }\n.rendered li { margin:0 0 0 2px!important }');
  expect(sanitizeDocumentCss('@keyframes spin { from { opacity: 0 } }')).toBe('');
  expect(sanitizeDocumentCss('> p { color: red }')).toBe('');
});

test('keeps media queries, scoped inside', () => {
  expect(sanitizeDocumentCss('@media (min-width: 40rem) { p { color: red } }'))
    .toBe('@media (min-width:40rem) { .rendered p { color:red } }');
});

test('sanitizes style attributes with the same rules, or removes them', () => {
  expect(sanitizeInlineStyle('color:red; position:fixed; margin: 0')).toBe('color:red; margin:0');
  expect(sanitizeInlineStyle('display:none')).toBeNull();
  expect(sanitizeInlineStyle('background: url(https://example.com/a.png)')).toBeNull();
  expect(sanitizeInlineStyle('color: red; } body {')).toBe('color:red');
});
