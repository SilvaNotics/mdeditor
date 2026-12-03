import { expect, it } from 'vitest';
import { languages, localError, messages, translate } from './locale';

function placeholders(text: string) {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

it('defines every message for every language with matching placeholders', () => {
  expect(Object.keys(languages)).toHaveLength(6);
  for (const [key, texts] of Object.entries(messages)) {
    expect(texts, key).toHaveLength(6);
    for (const text of texts) {
      expect(text.trim().length, key).toBeGreaterThan(0);
      expect(placeholders(text), `${key}: ${text}`).toEqual(placeholders(texts[0]));
    }
  }
});

it('translates each language by its declared position', () => {
  expect(Object.keys(languages)).toEqual(['en', 'zh', 'ja', 'fr', 'de', 'ru']);
  expect(translate('zh', 'previewTooLarge')).toBe(messages.previewTooLarge[1]);
  expect(translate('ru', 'heading', { level: 2 })).toBe('Заголовок 2');
  expect(translate('en', 'invalidTheme', { file: 'a.json' })).toBe('a.json: invalid theme');
});

it('names untitled documents in the selected language without a file extension', () => {
  expect(translate('en', 'untitled')).toBe('Untitled');
  expect(translate('zh', 'untitled')).toBe('未命名');
  expect(translate('ja', 'untitled')).toBe('無題');
});

it('maps the errors the backend reports verbatim back to the selected language', () => {
  expect(localError(messages.diskConflict[0], 'zh')).toBe(messages.diskConflict[1]);
  expect(localError(messages.previewTooLarge[0], 'de')).toBe(messages.previewTooLarge[4]);
  expect(localError('Unexpected failure', 'zh')).toBe('Unexpected failure');
});
