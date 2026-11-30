export interface ObsidianTheme { id: string; name: string; css: string }

const palette = {
  background: ['background-secondary'], surface: ['background-primary'], panel: ['background-modifier-hover', 'background-secondary-alt'],
  hover: ['background-modifier-hover'], text: ['text-normal'], muted: ['text-muted', 'text-faint'], border: ['background-modifier-border'],
  accent: ['interactive-accent', 'text-accent'], 'on-accent': ['text-on-accent'], code: ['code-background'],
  selection: ['text-selection'], error: ['text-error'], 'error-background': ['background-modifier-error'], warning: ['text-warning'],
};
const typography = {
  'document-font': { property: 'font-family', variables: ['font-text-theme', 'font-text'] },
  'document-size': { property: 'font-size', variables: ['font-text-size'] },
  'document-line-height': { property: 'line-height', variables: ['line-height-normal'] },
  'mono': { property: 'font-family', variables: ['font-monospace-theme', 'font-monospace'] },
  'heading-font': { property: 'font-family', variables: ['heading-font', 'h1-font'] },
  'heading-h1': { property: 'font-size', variables: ['h1-size'] },
  'heading-h2': { property: 'font-size', variables: ['h2-size'] },
  'heading-h3': { property: 'font-size', variables: ['h3-size'] },
};

export function obsidianTokens(css: string, dark: boolean): Record<string, string> {
  // Parse in a detached sheet. Only allowlisted computed values reach the app.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const root = document.createElement('div');
  root.hidden = true;
  const sandbox = root.attachShadow({ mode: 'open' });
  const probe = document.createElement('body');
  probe.className = dark ? 'theme-dark' : 'theme-light';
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
    const result: Record<string, string> = {};
    function assign(token: string, property: string, variables: string[]) {
      for (const name of variables) {
        const value = computed.getPropertyValue(`--${name}`).trim();
        if (!value || /^(inherit|initial|unset|revert(?:-layer)?)$/i.test(value) || !CSS.supports(property, value)) continue;
        result[`--${token}`] = value;
        break;
      }
    }
    for (const [token, variables] of Object.entries(palette)) assign(token, 'color', variables);
    for (const [token, { property, variables }] of Object.entries(typography)) assign(token, property, variables);
    return result;
  } finally {
    root.remove();
  }
}
