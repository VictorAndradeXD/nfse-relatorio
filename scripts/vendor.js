#!/usr/bin/env node
/* Copia o ExcelJS (node_modules) para vendor/, já que extensões MV3 não podem
 * carregar scripts remotos. Rode depois de atualizar a dependência.
 * Uso: npm run vendor */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const pkg = path.join(ROOT, 'node_modules', 'exceljs');
const versao = require(path.join(pkg, 'package.json')).version;
fs.mkdirSync(path.join(ROOT, 'vendor'), { recursive: true });
fs.copyFileSync(path.join(pkg, 'dist', 'exceljs.min.js'), path.join(ROOT, 'vendor', 'exceljs.min.js'));
fs.copyFileSync(path.join(pkg, 'LICENSE'), path.join(ROOT, 'vendor', 'exceljs.LICENSE'));
fs.writeFileSync(path.join(ROOT, 'vendor', 'VERSOES.md'),
  `# Bibliotecas empacotadas\n\n- ExcelJS ${versao} (MIT): \`exceljs.min.js\`, licença em \`exceljs.LICENSE\`. Origem: pacote npm \`exceljs\`, arquivo \`dist/exceljs.min.js\`.\n`);
console.log(`✔ vendor/exceljs.min.js (ExcelJS ${versao})`);
