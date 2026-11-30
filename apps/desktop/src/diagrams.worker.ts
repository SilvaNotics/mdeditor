import { render } from 'pele';

self.onmessage = (event: MessageEvent<string[]>) => {
  self.postMessage(event.data.map((source) => {
    try {
      return { svg: render(source, { links: false, images: false }).svg };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }));
};
