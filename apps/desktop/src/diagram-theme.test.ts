// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { render } from 'pele';
import { currentTheme, peleTheme, themedDiagram } from './diagram-theme';

const tokens: Record<string, string> = {
  '--panel': '#232d3e',
  '--text': '#e8edf6',
  '--muted': '#b0bed2',
  '--surface': '#1c2330',
  '--background': '#161b25',
  '--border': '#374860',
  '--accent': '#9bb6ff',
  '--error': '#ffb7a0',
};

const series: Record<string, string> = {
  '--series-1': '#8fb8ff',
  '--series-2': '#f5b26b',
  '--series-3': '#7fd1a4',
  '--series-4': '#f28f96',
};

const read = (token: string) => tokens[token] ?? '';
const readSeries = (token: string) => series[token] ?? tokens[token] ?? '';

// Variables the library reads but that are not colors, so the theme leaves them alone.
const decorative = /^--pele-(?:font|font-mono|radius|title-weight|heading-weight|zoom-)/;

function colorsUsed(svg: string) {
  return [...new Set(svg.match(/--pele-[a-z0-9-]+/g) ?? [])]
    .filter((name) => !decorative.test(name))
    .sort();
}

test('copies the app theme onto the diagram variables', () => {
  const theme = peleTheme(read);
  expect(theme).toContain('--pele-bg:#232d3e');
  expect(theme).toContain('--pele-fg:#e8edf6');
  expect(theme).toContain('--pele-line:#b0bed2');
  expect(theme).toContain('--pele-critical:#ffb7a0');
  expect(theme.split(';')).toHaveLength(peleTheme(() => '').split(';').length);
});

test('falls back to the dark palette when a token is missing', () => {
  expect(peleTheme(() => '')).toContain('--pele-bg:#161b25');
});

test('replaces the library palette with the theme series, one hue per entry', () => {
  const themed = peleTheme(readSeries);
  expect(themed).toContain('--pele-series-1:#8fb8ff');
  expect(themed).toContain('--pele-series-4:#f28f96');
  // Missing series entries keep the library colours instead of collapsing to one hue.
  expect(peleTheme(read)).toContain('--pele-series-1:#4c78a8');
  expect(peleTheme(read)).toContain('--pele-series-8:#9d755d');
  const palette = [...peleTheme(readSeries).matchAll(/--pele-series-\d+:([^;]+)/g)].map(([, value]) => value);
  expect(new Set(palette).size).toBe(palette.length);
});

test('themes every colour the diagrams library draws with', () => {
  const sources = [
    'flowchart LR\n  A[开始] --> B{判断}\n  B -->|Yes| C[执行]',
    'sequenceDiagram\n  A->>B: 请求\n  B-->>A: 响应',
    'stateDiagram-v2\n  [*] --> 空闲\n  空闲 --> 运行: 启动',
    'classDiagram\n  class 用户 {\n    +String 名称\n  }',
    'pie title 图例\n  "桌面" : 65\n  "移动" : 20\n  "平板" : 15',
  ];
  const defined = new Set(peleTheme(read).split(';').map((entry) => entry.split(':')[0]));
  const used = new Set(sources.flatMap((source) => colorsUsed(render(source, { links: false, images: false }).svg)));
  expect(used.size).toBeGreaterThan(5);
  expect([...used].filter((name) => !defined.has(name))).toEqual([]);
});

test('injects the theme next to the library lookups and leaves other markup alone', () => {
  const svg = render('flowchart LR\n  A --> B', { links: false, images: false }).svg;
  const themed = themedDiagram(svg, read);
  expect(themed).toContain('style="--pele-bg:#232d3e;');
  expect(themed).not.toContain('<style>');
  expect(themed).toContain('var(--pele-bg,#fff)');
  expect(themed.replace(`style="${peleTheme(read)};`, 'style="')).toBe(svg);
  expect(themedDiagram('not markup', read)).toBe('not markup');
});

test('reports the active theme so cached diagrams can be invalidated', () => {
  document.documentElement.dataset.theme = 'midnight';
  expect(currentTheme()).toBe('midnight');
  document.documentElement.removeAttribute('data-theme');
});
