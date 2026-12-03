/** The URL behind a preview link, or null when the scheme is not allowed. */
export function linkTarget(value: string | null | undefined): string | null {
  const url = value?.trim() ?? '';
  if (url.length > 2048 || /[\u0000-\u001f\u007f]/u.test(url)) return null;
  return /^(?:https?:\/\/|mailto:)/i.test(url) ? url : null;
}
