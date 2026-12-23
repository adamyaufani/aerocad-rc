const XML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/**
 * Text for SVG/XML markup built as a string. Design names, spar names and labels come from imported
 * design files, so every interpolated text must go through this (a raw "&" also breaks the file).
 */
export function escapeXml(text: unknown): string {
  return String(text).replace(/[&<>"']/g, (ch) => XML_ENTITIES[ch]);
}
