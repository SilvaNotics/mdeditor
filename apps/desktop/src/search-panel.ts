import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, SearchQuery, selectMatches, setSearchQuery } from '@codemirror/search';
import { runScopeHandlers, type EditorView, type Panel, type ViewUpdate } from '@codemirror/view';

function icon(path: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const shape = document.createElementNS(svg.namespaceURI, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

/** Keep CodeMirror's search engine and shortcuts, with a theme-aware, responsive surface. */
export function createSearchPanel(view: EditorView): Panel {
  let query = getSearchQuery(view.state);
  const dom = document.createElement('div');
  dom.className = 'cm-search';
  const layout = document.createElement('div');
  layout.className = 'search-layout';
  dom.append(layout);
  const phrase = (text: string) => view.state.phrase(text);
  function button(name: string, label: string, action: () => void, content?: Node) {
    const element = document.createElement('button');
    element.type = 'button';
    element.name = name;
    element.className = 'search-button';
    element.title = phrase(label);
    element.setAttribute('aria-label', phrase(label));
    element.append(content ?? phrase(label));
    element.onclick = action;
    return element;
  }
  function field(name: string, label: string) {
    const input = document.createElement('input');
    input.type = 'text';
    input.name = name;
    input.className = 'search-input';
    input.placeholder = phrase(label);
    input.setAttribute('aria-label', phrase(label));
    input.setAttribute('form', '');
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.oninput = commit;
    return input;
  }
  const search = field('search', 'Find');
  search.setAttribute('main-field', 'true');
  const replace = field('replace', 'Replace');
  const toggles = [
    ['case', 'match case', 'Aa', 'caseSensitive'],
    ['re', 'regexp', '.*', 'regexp'],
    ['word', 'by word', 'ab', 'wholeWord'],
  ] as const;
  const options = toggles.map(([name, label, text, property]) => {
    const toggle = button(name, label, () => {
      query = new SearchQuery({ ...query, [property]: !query[property] });
      commit();
    });
    toggle.textContent = text;
    toggle.classList.add('search-option');
    return toggle;
  });
  function row(input: HTMLInputElement, path: string, controls: HTMLElement[], withOptions = false) {
    const line = document.createElement('div');
    line.className = 'search-row';
    const box = document.createElement('div');
    box.className = 'search-field';
    box.append(icon(path), input);
    if (withOptions) {
      const group = document.createElement('div');
      group.className = 'search-options';
      group.append(...options);
      box.append(group);
    }
    const actions = document.createElement('div');
    actions.className = 'search-actions';
    actions.append(...controls);
    line.append(box, actions);
    return line;
  }
  const next = button('next', 'next', () => { findNext(view); }, icon('M12 5v14m-6-6 6 6 6-6'));
  const previous = button('prev', 'previous', () => { findPrevious(view); }, icon('M12 19V5m-6 6 6-6 6 6'));
  next.title += ' (Enter)';
  previous.title += ' (Shift+Enter)';
  const navigation = document.createElement('div');
  navigation.className = 'search-navigation';
  navigation.append(previous, next);
  layout.append(row(search, 'm21 21-4.35-4.35 M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0', [
    navigation, button('select', 'select matches', () => { selectMatches(view); }),
  ], true));
  if (!view.state.readOnly) layout.append(row(replace, 'M4 7h11m-3-3 3 3-3 3M20 17H9m3-3-3 3 3 3', [
    button('replace', 'replace', () => { replaceNext(view); }),
    button('replaceAll', 'replace all', () => { replaceAll(view); }),
  ]));
  const close = button('close', 'close', () => { closeSearchPanel(view); }, icon('m6 6 12 12M6 18 18 6'));
  close.classList.add('search-close');
  close.title += ' (Esc)';
  dom.append(close);

  function sync() {
    search.value = query.search;
    replace.value = query.replace;
    toggles.forEach(([, , , property], index) => options[index]!.setAttribute('aria-pressed', String(query[property])));
    search.setAttribute('aria-invalid', String(Boolean(query.search) && !query.valid));
    for (const action of dom.querySelectorAll<HTMLButtonElement>('.search-actions button')) action.disabled = !query.valid;
  }
  function commit() {
    const nextQuery = new SearchQuery({ ...query, search: search.value, replace: replace.value });
    // A toggle changes the local query before dispatch, so compare against the editor state.
    query = nextQuery;
    sync();
    if (!query.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(query) });
  }
  dom.onkeydown = (event) => {
    if (event.isComposing) return;
    if (runScopeHandlers(view, event, 'search-panel')) event.preventDefault();
    else if (event.key === 'Enter' && event.target === search) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    } else if (event.key === 'Enter' && event.target === replace) {
      event.preventDefault();
      replaceNext(view);
    }
  };
  sync();
  return {
    dom,
    mount() { search.select(); },
    update(update: ViewUpdate) {
      const nextQuery = getSearchQuery(update.state);
      if (!query.eq(nextQuery)) { query = nextQuery; sync(); }
    },
  };
}
