// Generates the PDF fixtures used by tests and the eval, so they are reproducible from code.
// Run: npx tsx scripts/make-fixtures.ts
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const outDir = path.resolve(import.meta.dirname, '../../../fixtures');

// Fixed dates so regenerating fixtures produces identical bytes (no noise in git, stable sha256).
async function fixedDatePdf() {
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));
  pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));
  return pdf;
}

async function tablePdf() {
  const pdf = await fixedDatePdf();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Page 1: prose
  const p1 = pdf.addPage([595, 842]);
  p1.drawText('Northwind Logistics - Annual Report 2025', { x: 50, y: 780, size: 18, font: bold });
  const prose = [
    'Northwind Logistics operates 14 warehouses across three regions. In 2025 the company',
    'focused on reducing delivery times and expanding cold-chain capacity.',
    '',
    'The board approved a dividend of 0.42 EUR per share, payable on 15 May 2026.',
    'Employee headcount grew from 2,310 to 2,655 during the year.',
  ];
  prose.forEach((t, i) => p1.drawText(t, { x: 50, y: 740 - i * 16, size: 11, font }));

  // Page 2: a real table (columns aligned by x position, no text separators)
  const p2 = pdf.addPage([595, 842]);
  p2.drawText('Table 3: Revenue by region (EUR millions)', { x: 50, y: 780, size: 13, font: bold });
  const cols = [50, 210, 310, 410];
  const rows = [
    ['Region', 'FY2024', 'FY2025', 'Change'],
    ['North', '41.2', '45.9', '+11.4%'],
    ['Central', '38.7', '36.1', '-6.7%'],
    ['South', '22.5', '27.3', '+21.3%'],
    ['Total', '102.4', '109.3', '+6.7%'],
  ];
  rows.forEach((row, r) =>
    row.forEach((cell, c) =>
      p2.drawText(cell, { x: cols[c]!, y: 740 - r * 20, size: 11, font: r === 0 ? bold : font }),
    ),
  );
  p2.drawText('Central region revenue declined because the Leipzig hub closed for renovation.', {
    x: 50,
    y: 600,
    size: 11,
    font,
  });
  p2.drawLine({ start: { x: 50, y: 752 }, end: { x: 480, y: 752 }, color: rgb(0.6, 0.6, 0.6) });
  fs.writeFileSync(path.join(outDir, 'annual-report-tables.pdf'), await pdf.save());
}

/** Two versions of the same policy (same filename) with changed terms, for R3. */
async function versionedPolicy() {
  const versions = {
    v1: { window: '14 days', fee: '10%', contact: 'returns@northwind.example' },
    v2: { window: '30 days', fee: '5%', contact: 'support@northwind.example' },
  };
  for (const [v, t] of Object.entries(versions)) {
    const pdf = await fixedDatePdf();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const page = pdf.addPage([595, 842]);
    page.drawText('Northwind Customer Returns Policy', { x: 50, y: 780, size: 16, font: bold });
    const lines = [
      `Customers may return unused items within ${t.window} of delivery for a full refund.`,
      `Opened items are accepted with a restocking fee of ${t.fee} of the item price.`,
      'Refunds are issued to the original payment method within 5 business days.',
      `Questions about returns can be sent to ${t.contact}.`,
    ];
    lines.forEach((l, i) => page.drawText(l, { x: 50, y: 740 - i * 18, size: 11, font }));
    const dir = path.join(outDir, 'versions', v);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'returns-policy.pdf'), await pdf.save());
  }
}

/** A typed cover page plus a scanned page (an image with no text layer), for OCR (R4). */
async function scannedPdf() {
  const pdf = await fixedDatePdf();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const cover = pdf.addPage([595, 842]);
  cover.drawText('Facilities file: inspection records for the Leipzig hub, 2026.', {
    x: 50,
    y: 780,
    size: 12,
    font,
  });
  cover.drawText('The following page is a scanned copy of the signed paper memo.', {
    x: 50,
    y: 760,
    size: 12,
    font,
  });
  const png = await pdf.embedPng(fs.readFileSync(path.join(outDir, 'src', 'scanned-memo.png')));
  const page = pdf.addPage([595, 842]);
  page.drawImage(png, { x: 0, y: 0, width: 595, height: 842 });
  fs.writeFileSync(path.join(outDir, 'inspection-scanned.pdf'), await pdf.save());
}

fs.mkdirSync(outDir, { recursive: true });
await tablePdf();
await versionedPolicy();
await scannedPdf();
console.log('fixtures written to', outDir);
