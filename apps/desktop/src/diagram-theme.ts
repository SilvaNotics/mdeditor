// Diagrams are rendered in a worker and shown through an <img>, so page CSS cannot reach them.
// The theme is therefore copied into the SVG itself as --pele-* custom properties, which is the
// only knob the diagrams library reads. Colours the library leaves alone are its own categorical
// palette (pie slices) and font/radius defaults.
const pele: Array<[string, string, string]> = [
  ['--pele-bg', '--panel', '#161b25'],
  ['--pele-fg', '--text', '#e8edf6'],
  ['--pele-muted', '--muted', '#b0bed2'],
  ['--pele-surface', '--surface', '#1c2330'],
  ['--pele-surface-alt', '--background', '#12161f'],
  ['--pele-border', '--border', '#374860'],
  ['--pele-line', '--muted', '#b0bed2'],
  ['--pele-accent', '--accent', '#9bb6ff'],
  ['--pele-critical', '--error', '#ffb7a0'],
  ['--pele-error', '--error', '#ffb7a0'],
];

/** The theme in effect, so cached diagrams are not reused with stale colors. */
export function currentTheme() {
  return typeof document === 'undefined' ? '' : document.documentElement.dataset.theme ?? '';
}

export function peleTheme(read: (token: string) => string = (token) => {
  if (typeof window === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(token);
}): string {
  return pele
    .map(([variable, token, fallback]) => `${variable}:${read(token).trim() || fallback}`)
    .join(';');
}

// The library writes its own `var()` lookups into the root `style` attribute, so the values have to
// sit next to them: an inline declaration always wins over a stylesheet, and no browser has to
// resolve `:root` inside an SVG that is loaded as an image.
const root = /<svg\b[^>]*>/i;

/** Returns the SVG with the current theme baked in, ready for a data: URL. */
export function themedDiagram(svg: string, read?: (token: string) => string): string {
  const theme = peleTheme(read);
  if (!theme || !root.test(svg)) return svg;
  return svg.replace(root, (tag) => tag.includes('style="')
    ? tag.replace('style="', `style="${theme};`)
    : tag.replace(/>$/, ` style="${theme}">`));
}
