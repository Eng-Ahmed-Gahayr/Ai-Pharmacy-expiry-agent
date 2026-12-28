const path = require('path');
const { buildTemplateWorkbook } = require('../excel');

async function main() {
  const outPath = path.resolve(__dirname, '../../../daawooyin-template.xlsx');
  const workbook = await buildTemplateWorkbook();
  await workbook.toFile(outPath);
  console.log(`Generated ${outPath}`);
}

main().catch(err => {
  console.error('makeTemplate failed:', err.message);
  process.exit(1);
});
