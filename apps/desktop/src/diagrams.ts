import { peleTheme, themedDiagram } from './diagram-theme';

export type DiagramResult = { svg: string } | { error: string };
export type RenderDiagrams = (sources: string[], signal: AbortSignal) => Promise<DiagramResult[]>;

// Reuse the diagrams from the last successful preview if prose alone changed, but never across a
// theme change: the colors are baked into the SVG. The key is the resolved palette rather than the
// theme name, because a custom or imported theme changes colors without changing the name.
export function createDiagramRenderer(): RenderDiagrams {
  let previous = new Map<string, DiagramResult>();
  let cachedTheme = '';
  return async (sources, signal) => {
    const theme = peleTheme();
    if (theme !== cachedTheme) {
      previous = new Map();
      cachedTheme = theme;
    }
    const missing = [...new Set(sources)].filter((source) => !previous.has(source));
    const results = missing.length ? await inWorker(missing, signal) : [];
    const fresh = new Map(missing.map((source, index) => [source, results[index]!]));
    const output = sources.map((source) => previous.get(source) ?? fresh.get(source)!);
    if (!signal.aborted) {
      previous = new Map(sources.map((source, index) => [source, output[index]!]));
    }
    return output;
  };
}

function inWorker(sources: string[], signal: AbortSignal): Promise<DiagramResult[]> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./diagrams.worker.ts', import.meta.url), { type: 'module' });
    // Bound diagram resource use even when the renderer cannot finish a job.
    const timeout = setTimeout(() => fail('Mermaid rendering timed out'), 5000);
    function cleanup() {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
    function abort() {
      cleanup();
      reject(signal.reason);
    }
    function fail(error: string) {
      cleanup();
      resolve(sources.map(() => ({ error })));
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<DiagramResult[]>) => {
      cleanup();
      resolve(event.data.map((result) => ('svg' in result ? { svg: themedDiagram(result.svg) } : result)));
    };
    worker.onerror = () => fail('Mermaid renderer could not start');
    worker.postMessage(sources);
  });
}
