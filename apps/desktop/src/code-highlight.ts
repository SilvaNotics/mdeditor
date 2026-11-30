import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cmake from 'highlight.js/lib/languages/cmake';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import makefile from 'highlight.js/lib/languages/makefile';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

for (const [name, grammar] of Object.entries({
  bash, c, cmake, cpp, css, go, java, javascript, json, makefile, powershell, python, rust, sql, typescript, xml, yaml,
})) hljs.registerLanguage(name, grammar);

export function highlightCode(block: Element, language: string) {
  if (!hljs.getLanguage(language)) return;
  // Only send text to the highlighter; it escapes it before adding token spans.
  block.innerHTML = hljs.highlight(block.textContent ?? '', { language, ignoreIllegals: true }).value;
  block.classList.add('hljs');
}
