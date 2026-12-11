// Generates the PDF fixtures used by tests and the eval, so they are reproducible from code.
// Run: npx tsx scripts/make-fixtures.ts
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const outDir = path.resolve(import.meta.dirname, '../../../fixtures');

async function tablePdf() {
  const pdf = await PDFDocument.create();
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

fs.mkdirSync(outDir, { recursive: true });
await tablePdf();
console.log('fixtures written to', outDir);
