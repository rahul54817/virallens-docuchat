import { AppError } from '../../utils/app-error.js';

/** MIME types browsers send for PDFs. The client's claim is checked again against the file bytes. */
export const PDF_MIME_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'application/x-pdf']);

const PDF_SIGNATURE = Buffer.from('%PDF-', 'ascii');
const MAX_NAME_LENGTH = 255;
const FALLBACK_NAME = 'document.pdf';

export const unsupportedFileType = () =>
  new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF files are supported');

/** True if the bytes start with the PDF header. The MIME type alone is client-controlled. */
export function hasPdfSignature(contents: Buffer): boolean {
  return contents.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE);
}

/**
 * Turns a client-supplied file name into a safe display name: no directory parts, no control
 * characters, at most 255 characters. Only ever used for display, never as a file path.
 */
export function toDisplayName(originalName: string): string {
  const baseName = originalName.split(/[\\/]/).pop() ?? '';
  const cleaned = baseName
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return FALLBACK_NAME;
  // Count code points, not UTF-16 units, so a cut never splits an emoji or accented letter.
  return Array.from(cleaned).slice(0, MAX_NAME_LENGTH).join('');
}
