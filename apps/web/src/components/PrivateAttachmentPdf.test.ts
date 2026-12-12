// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { checkStaticPdf } from './PrivateAttachmentPdf';

// Use actual PDF objects and cross-references to exercise PDF.js, including the last page.
function fixture(catalog = '', secondPage = '') {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 200 300] >>',
    '<< /Type /Page /Parent 2 0 R >>',
    `<< /Type /Page /Parent 2 0 R ${secondPage} >>`,
  ];
  let file = '%PDF-1.7\n';
  const offsets: number[] = [];
  for (const [i, value] of objects.entries()) {
    offsets.push(file.length);
    file += `${i + 1} 0 obj\n${value}\nendobj\n`;
  }
  const xref = file.length;
  file += 'xref\n0 5\n0000000000 65535 f \n';
  for (const offset of offsets) file += `${String(offset).padStart(10, '0')} 00000 n \n`;
  file += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(file);
}

describe('PDF.js static document validation', () => {
  it.each([
    ['', '', true],
    ['/OpenAction << /S /JavaScript /JS (void 0) >>', '', false],
    ['', '/AA << /O << /S /JavaScript /JS (void 0) >> >>', false],
    ['', '/Annots [<< /Type /Annot /Subtype /Text /Rect [1 1 100 100] >>]', false],
  ] as const)('checks catalog %s and last page %s', async (catalog, page, allowed) => {
    const task = getDocument({ data: fixture(catalog, page), useSystemFonts: false, verbosity: 0 });
    try {
      const document = await task.promise;
      expect(document.numPages).toBe(2);
      const checked = checkStaticPdf(document, new AbortController().signal);
      if (allowed) await expect(checked).resolves.toBeUndefined();
      else await expect(checked).rejects.toThrow(/Interactive/);
    } finally {
      await task.destroy();
    }
  });
});
