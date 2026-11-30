import { expect, test } from 'vitest';
import { decodeDocument, encodeDocument } from './document-format';

test('preserves a UTF-8 BOM and a uniform CRLF file', () => {
  const raw = '\uFEFF# 中文\r\n\r\nbody\r\n';
  const document = decodeDocument(raw);
  expect(document.text).toBe('# 中文\n\nbody\n');
  expect(encodeDocument(document.text + 'next\n', document.format)).toBe(raw + 'next\r\n');
});

test('normalizes mixed line endings to LF', () => {
  const document = decodeDocument('a\r\nb\nc\rd');
  expect(encodeDocument(document.text, document.format)).toBe('a\nb\nc\nd');
});
