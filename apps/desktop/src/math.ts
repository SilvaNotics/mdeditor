import katex from 'katex';
import 'katex/dist/katex.min.css';

export function renderMath(text: string, element: HTMLElement, displayMode: boolean) {
  katex.render(text, element, { displayMode, trust: false, throwOnError: true, maxExpand: 1000, maxSize: 100 });
}
