export interface ObsidianTheme { id: string; name: string; css: string }

interface Mapping { token: string; property: string; variables: string[] }

// Obsidian ships this base palette and most themes override only a handful of entries, so a theme
// has to be composed over it. Without the base, a partial theme leaves our own dark colours in
// place and looks like it was ignored.
export const obsidianDefaults: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    'accent-h': '254',
    'accent-s': '80%',
    'accent-l': '68%',
    'interactive-accent': 'hsl(var(--accent-h), var(--accent-s), var(--accent-l))',
    'interactive-accent-hsl': 'var(--accent-h), var(--accent-s), var(--accent-l)',
    'background-primary': '#ffffff',
    'background-secondary': '#f2f3f5',
    'background-secondary-alt': '#e8e9ec',
    'background-modifier-border': '#e0e0e0',
    'background-modifier-hover': 'rgba(0, 0, 0, 0.06)',
    'background-modifier-error': 'rgba(233, 49, 71, 0.15)',
    'text-normal': '#2e3338',
    'text-muted': '#6b6b6b',
    'text-faint': '#8a8a8a',
    'text-on-accent': '#ffffff',
    'text-selection': 'rgba(42, 141, 255, 0.28)',
    'text-error': '#e93147',
    'text-warning': '#ec7500',
    'code-background': '#f6f6f6',
    'line-height-normal': '1.5',
    'font-text-size': '16px',
    'h1-size': '1.802em',
    'h2-size': '1.602em',
    'h3-size': '1.424em',
  },
  dark: {
    'accent-h': '254',
    'accent-s': '80%',
    'accent-l': '68%',
    'interactive-accent': 'hsl(var(--accent-h), var(--accent-s), var(--accent-l))',
    'interactive-accent-hsl': 'var(--accent-h), var(--accent-s), var(--accent-l)',
    'background-primary': '#1e1e1e',
    'background-secondary': '#161616',
    'background-secondary-alt': '#101010',
    'background-modifier-border': '#363636',
    'background-modifier-hover': 'rgba(255, 255, 255, 0.06)',
    'background-modifier-error': 'rgba(233, 49, 71, 0.25)',
    'text-normal': '#dcddde',
    'text-muted': '#b3b3b3',
    'text-faint': '#808080',
    'text-on-accent': '#ffffff',
    'text-selection': 'rgba(42, 141, 255, 0.35)',
    'text-error': '#fb464c',
    'text-warning': '#e9973f',
    'code-background': '#2a2a2a',
    'line-height-normal': '1.5',
    'font-text-size': '16px',
    'h1-size': '1.802em',
    'h2-size': '1.602em',
    'h3-size': '1.424em',
  },
};

// Colors first, then typography. The first defined variable of a token wins.
export const obsidianMappings: Mapping[] = [
  { token: 'background', property: 'color', variables: ['background-secondary'] },
  { token: 'surface', property: 'color', variables: ['background-primary'] },
  { token: 'panel', property: 'color', variables: ['background-secondary-alt', 'background-modifier-hover'] },
  { token: 'hover', property: 'color', variables: ['background-modifier-hover'] },
  { token: 'text', property: 'color', variables: ['text-normal'] },
  { token: 'muted', property: 'color', variables: ['text-muted', 'text-faint'] },
  { token: 'border', property: 'color', variables: ['background-modifier-border'] },
  { token: 'accent', property: 'color', variables: ['interactive-accent', 'text-accent'] },
  { token: 'on-accent', property: 'color', variables: ['text-on-accent'] },
  { token: 'code', property: 'color', variables: ['code-background'] },
  { token: 'selection', property: 'color', variables: ['text-selection'] },
  { token: 'error', property: 'color', variables: ['text-error'] },
  { token: 'error-background', property: 'color', variables: ['background-modifier-error'] },
  { token: 'warning', property: 'color', variables: ['text-warning'] },
  { token: 'document-font', property: 'font-family', variables: ['font-text-theme', 'font-text'] },
  { token: 'document-size', property: 'font-size', variables: ['font-text-size'] },
  { token: 'document-line-height', property: 'line-height', variables: ['line-height-normal'] },
  { token: 'mono', property: 'font-family', variables: ['font-monospace-theme', 'font-monospace'] },
  { token: 'heading-font', property: 'font-family', variables: ['heading-font', 'h1-font'] },
  { token: 'heading-h1', property: 'font-size', variables: ['h1-size'] },
  { token: 'heading-h2', property: 'font-size', variables: ['h2-size'] },
  { token: 'heading-h3', property: 'font-size', variables: ['h3-size'] },
];

/** Copies the Obsidian custom properties that are literal and valid for their token. */
export function mapObsidianValues(
  read: (variable: string) => string,
  supports: (property: string, value: string) => boolean,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const { token, property, variables } of obsidianMappings) {
    for (const name of variables) {
      const value = read(name).trim();
      if (!value || /^(inherit|initial|unset|revert(?:-layer)?)$/i.test(value)) continue;
      // A reference to a variable this app never defines would compute to nothing
      // outside the theme sandbox, so only literal values are copied over.
      if (/var\(/i.test(value) || !supports(property, value)) continue;
      result[`--${token}`] = value;
      break;
    }
  }
  return result;
}

export function obsidianTokens(css: string, dark: boolean): Record<string, string> {
  // Parse in a detached sheet. Only allowlisted computed values reach the app.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const root = document.createElement('div');
  root.hidden = true;
  const sandbox = root.attachShadow({ mode: 'open' });
  const probe = document.createElement('body');
  probe.className = dark ? 'theme-dark' : 'theme-light';
  for (const [name, value] of Object.entries(obsidianDefaults[dark ? 'dark' : 'light'])) {
    probe.style.setProperty(`--${name}`, value);
  }
  sandbox.append(probe);
  document.body.append(root);

  function readRules(rules: CSSRuleList) {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const mode = dark ? 'dark' : 'light';
        const condition = rule.conditionText.replace(/\(prefers-color-scheme:\s*(dark|light)\)/g,
          (_match, appearance) => mode === appearance ? '(min-width: 0px)' : '(max-width: 0px)');
        if (window.matchMedia(condition).matches) readRules(rule.cssRules);
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) readRules(rule.cssRules);
      } else if (rule instanceof CSSStyleRule) {
        const selector = rule.selectorText.replace(/:root\b|\bhtml(?=[.#\s,:]|$)/g, 'body');
        if (!probe.matches(selector)) continue;
        for (const name of rule.style) {
          if (!name.startsWith('--')) continue;
          const priority = rule.style.getPropertyPriority(name);
          if (!priority && probe.style.getPropertyPriority(name)) continue;
          probe.style.setProperty(name, rule.style.getPropertyValue(name), priority);
        }
      }
    }
  }

  try {
    readRules(sheet.cssRules);
    const computed = getComputedStyle(probe);
    return mapObsidianValues(
      (name) => computed.getPropertyValue(`--${name}`),
      (property, value) => CSS.supports(property, value),
    );
  } finally {
    root.remove();
  }
}
