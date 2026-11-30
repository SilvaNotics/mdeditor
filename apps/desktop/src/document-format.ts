export interface DocumentFormat {
  bom: boolean;
  ending: '\n' | '\r\n';
}

export const defaultFormat: DocumentFormat = { bom: false, ending: '\n' };

export function decodeDocument(raw: string) {
  const bom = raw.startsWith('\uFEFF');
  const body = bom ? raw.slice(1) : raw;
  const endings = body.match(/\r\n|[\r\n]/g) ?? [];
  const ending = endings.length && endings.every((value) => value === '\r\n') ? '\r\n' : '\n';
  const format: DocumentFormat = { bom, ending };
  return { text: body.replace(/\r\n?/g, '\n'), format };
}

export function encodeDocument(text: string, format: DocumentFormat) {
  return (format.bom ? '\uFEFF' : '') + text.replaceAll('\n', format.ending);
}
