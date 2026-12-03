export const codeFonts = {
  mono: { label: 'Monospace', css: 'var(--mono)' },
  consolas: { label: 'Consolas', css: 'Consolas, var(--mono)' },
  cascadia: { label: 'Cascadia Code', css: '"Cascadia Code", var(--mono)' },
  jetbrains: { label: 'JetBrains Mono', css: '"JetBrains Mono", var(--mono)' },
  fira: { label: 'Fira Code', css: '"Fira Code", var(--mono)' },
  'source-code': { label: 'Source Code Pro', css: '"Source Code Pro", var(--mono)' },
} as const;
export type CodeFont = keyof typeof codeFonts;

export interface EditorPreferences {
  fontFamily: 'system' | 'serif' | 'mono';
  fontSize: number;
  codeFontFamily: CodeFont;
  codeFontSize: number;
  lineNumberFontFamily: 'code' | CodeFont;
  lineNumberFontSize: number;
  lineHeight: number;
  lineWidth: number;
  readableWidth: boolean;
  lineNumbers: boolean;
  activeLine: boolean;
  lineWrapping: boolean;
  tabSize: 2 | 4 | 8;
  insertSpaces: boolean;
  spellcheck: boolean;
  autoCloseBrackets: boolean;
  defaultMode: 'live' | 'source' | 'reading';
  autosave: boolean;
  autosaveDelay: number;
  restoreSession: boolean;
  showStatusBar: boolean;
  showToolbar: boolean;
}

export const defaultEditorPreferences: EditorPreferences = {
  fontFamily: 'system', fontSize: 16, lineHeight: 1.75, lineWidth: 720,
  codeFontFamily: 'mono', codeFontSize: 14,
  lineNumberFontFamily: 'code', lineNumberFontSize: 12,
  readableWidth: true, lineNumbers: true, activeLine: true, lineWrapping: true,
  tabSize: 2, insertSpaces: true, spellcheck: false, autoCloseBrackets: true,
  defaultMode: 'live', autosave: true, autosaveDelay: 750,
  restoreSession: true, showStatusBar: true, showToolbar: true,
};

export function normalizeEditorPreferences(value: unknown): EditorPreferences {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const result = { ...defaultEditorPreferences };
  for (const key of ['readableWidth', 'lineNumbers', 'activeLine', 'lineWrapping', 'insertSpaces',
    'spellcheck', 'autoCloseBrackets', 'autosave', 'restoreSession', 'showStatusBar', 'showToolbar'] as const) {
    if (typeof input[key] === 'boolean') result[key] = input[key];
  }
  for (const [key, min, max, integer] of [
    ['fontSize', 12, 32, true], ['lineHeight', 1.2, 2.4, false],
    ['codeFontSize', 10, 32, true],
    ['lineNumberFontSize', 10, 32, true],
    ['lineWidth', 480, 1200, true], ['autosaveDelay', 250, 5000, true],
  ] as const) {
    const number = input[key];
    if (typeof number === 'number' && Number.isFinite(number)) {
      result[key] = Math.max(min, Math.min(max, integer ? Math.round(number) : number));
    }
  }
  if (input.fontFamily === 'system' || input.fontFamily === 'serif' || input.fontFamily === 'mono') result.fontFamily = input.fontFamily;
  if (typeof input.codeFontFamily === 'string' && Object.hasOwn(codeFonts, input.codeFontFamily)) result.codeFontFamily = input.codeFontFamily as CodeFont;
  if (input.lineNumberFontFamily === 'code' || typeof input.lineNumberFontFamily === 'string' && Object.hasOwn(codeFonts, input.lineNumberFontFamily)) result.lineNumberFontFamily = input.lineNumberFontFamily as EditorPreferences['lineNumberFontFamily'];
  if (input.defaultMode === 'live' || input.defaultMode === 'source' || input.defaultMode === 'reading') result.defaultMode = input.defaultMode;
  if (input.tabSize === 2 || input.tabSize === 4 || input.tabSize === 8) result.tabSize = input.tabSize;
  return result;
}
