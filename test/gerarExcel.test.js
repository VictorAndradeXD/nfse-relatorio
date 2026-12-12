const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { fixture, chave } = require('./ajuda.js');
const { parsearListagem } = require('../lib/parserTabela.js');
const { parsearVisualizar } = require('../lib/parserVisualizar.js');
const { gerarExcel, nomeArquivo } = require('../lib/gerarExcel.js');

const listagem = parsearListagem(fixture('emitidas.html'));
const usuario = listagem.usuario;

function notasDeTeste({ detalhar }) {
  const notas = listagem.linhas.map((l) => ({ ...l, tipo: 'emitidas' }));
  if (detalhar) notas[0].detalhe = parsearVisualizar(fixture('visualizar.html'));
  notas.push({
    ...notas[1], chave: chave(7, '2611'), situacao: 'cancelada', situacaoRotulo: 'Cancelada',
    ativa: false, valor: 500, competencia: '2026-11', dataEmissao: '2026-11-05', detalhe: undefined,
  });
  notas.push({ ...notas[1], chave: chave(5, '2501'), valor: 250.5, competencia: '2025-01', dataEmissao: '2025-01-10', detalhe: undefined });
  return notas;
}

async function abrir(u8) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(u8);
  return wb;
}
const linhas = (ws) => { const out = []; ws.eachRow((r) => out.push(r.values.slice(1))); return out; };

test('aba Notas: tipos de célula, destaque das canceladas, cabeçalho e filtro', async () => {
  const wb = await abrir(await gerarExcel(notasDeTeste({ detalhar: true }), { tipo: 'emitidas', usuario, periodo: 'x' }, ExcelJS));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Notas', 'Resumo por mês', 'Resumo por tomador']);
  const ws = wb.getWorksheet('Notas');
  const cab = ws.getRow(1).values.slice(1);
  assert.equal(cab[0], 'Número');
  assert.equal(cab.at(-1), 'Chave de acesso');
  assert.ok(cab.includes('ISS') && cab.includes('IRRF retido') && cab.includes('Valor líquido'), 'colunas do detalhamento');
  assert.equal(ws.getRow(1).font.bold, true);
  assert.equal(ws.views[0].state, 'frozen');
  assert.equal(ws.views[0].ySplit, 1);
  assert.equal(ws.autoFilter, `A1:${ws.getColumn(cab.length).letter}1`);

  const col = (nome) => cab.indexOf(nome) + 1;
  // ordenadas por data: 2025-01-10, 2026-11-05 (cancelada), 2026-12-01 ×2
  const r2 = ws.getRow(2);
  assert.ok(r2.getCell(col('Data de emissão')).value instanceof Date);
  assert.equal(r2.getCell(col('Data de emissão')).value.toISOString().slice(0, 10), '2025-01-10');
  assert.equal(r2.getCell(col('Data de emissão')).numFmt, 'dd/mm/yyyy');
  assert.equal(r2.getCell(col('Competência')).numFmt, 'mm/yyyy');
  assert.equal(r2.getCell(col('Valor do serviço')).value, 250.5);
  assert.equal(r2.getCell(col('Valor do serviço')).numFmt, '#,##0.00');
  const doc = r2.getCell(col('Tomador CNPJ/CPF'));
  assert.equal(typeof doc.value, 'string');
  assert.equal(doc.numFmt, '@');
  const chave = r2.getCell(col('Chave de acesso'));
  assert.equal(typeof chave.value, 'string');
  assert.equal(chave.value.length, 50);

  const cancelada = ws.getRow(3);
  assert.equal(cancelada.getCell(col('Situação')).value, 'Cancelada');
  assert.equal(cancelada.getCell(1).fill.fgColor.argb, 'FFFCE4E4');
  assert.equal(cancelada.getCell(1).font.strike, true);

  const detalhada = linhas(ws).find((l) => l[col('Número') - 1] === 101);
  assert.equal(detalhada[col('Cód. tributação nacional') - 1], '990101');
  assert.equal(detalhada[col('ISS retido') - 1], 'Não');
  assert.equal(detalhada[col('Valor líquido') - 1], 1500);
});

test('sem detalhar: só as colunas da listagem', async () => {
  const wb = await abrir(await gerarExcel(notasDeTeste({ detalhar: false }), { tipo: 'emitidas', usuario, periodo: 'x' }, ExcelJS));
  const cab = wb.getWorksheet('Notas').getRow(1).values.slice(1);
  assert.ok(!cab.includes('ISS'));
  assert.deepEqual(wb.getWorksheet('Resumo por mês').getRow(1).values.slice(1), ['Competência', 'Notas', 'Canceladas/substituídas', 'Valor total']);
});

test('Resumo por mês: canceladas fora dos totais, total por ano e total geral', async () => {
  const wb = await abrir(await gerarExcel(notasDeTeste({ detalhar: true }), { tipo: 'emitidas', usuario, periodo: '01/01/2025 a 31/12/2026' }, ExcelJS));
  const ls = linhas(wb.getWorksheet('Resumo por mês'));
  const comp = (l) => (l[0] instanceof Date ? l[0].toISOString().slice(0, 7) : l[0]);
  const tabela = ls.slice(1, 7).map((l) => [comp(l), l[1], l[2], l[3]]);
  assert.deepEqual(tabela, [
    ['2025-01', 1, 0, 250.5],
    ['Total 2025', 1, 0, 250.5],
    ['2026-11', 0, 1, 0], // só a cancelada
    ['2026-12', 2, 0, 5750],
    ['Total 2026', 2, 1, 5750],
    ['Total geral', 3, 1, 6000.5],
  ]);
  assert.ok(ls.some((l) => String(l[0]).includes('01/01/2025 a 31/12/2026')));
});

test('Resumo por tomador: agrupa por documento, sem canceladas, do maior para o menor', async () => {
  const wb = await abrir(await gerarExcel(notasDeTeste({ detalhar: false }), { tipo: 'emitidas', usuario, periodo: 'x' }, ExcelJS));
  const ws = wb.getWorksheet('Resumo por tomador');
  const tabela = [];
  ws.eachRow((r) => tabela.push([1, 2, 3, 4].map((c) => r.getCell(c).value)));
  assert.deepEqual(tabela, [
    ['Tomador CNPJ/CPF', 'Tomador', 'Notas', 'Valor total'],
    ['33.333.333/0001-13', 'CLIENTE FICTICIO S.A.', 2, 4500.5],
    ['22.222.222/0001-12', 'EMPRESA EXEMPLO LTDA', 1, 1500],
    ['Total', null, 3, 6000.5],
  ]);
});

test('Recebidas: resumo por prestador e o usuário como tomador', async () => {
  const r = parsearListagem(fixture('recebidas.html'));
  const notas = r.linhas.map((l) => ({ ...l, tipo: 'recebidas' }));
  const wb = await abrir(await gerarExcel(notas, { tipo: 'recebidas', usuario: r.usuario, periodo: 'x' }, ExcelJS));
  assert.equal(wb.worksheets[2].name, 'Resumo por prestador');
  const ws = wb.getWorksheet('Notas');
  const cab = ws.getRow(1).values.slice(1);
  const l = ws.getRow(2).values.slice(1);
  assert.equal(l[cab.indexOf('Prestador CNPJ/CPF')], '44.444.444/0001-14');
  assert.equal(l[cab.indexOf('Tomador CNPJ/CPF')], '11.111.111/0001-11');
  assert.equal(l[cab.indexOf('Data de emissão')].toISOString().slice(0, 10), '2026-11-16');
});

test('nome do arquivo segue o padrão NFSe_<CNPJ>_<tipo>_<ano>.xlsx', () => {
  assert.equal(nomeArquivo({ doc: '11111111000111', tipo: 'emitidas', rotuloPeriodo: '2026' }), 'NFSe_11111111000111_emitidas_2026.xlsx');
  assert.equal(nomeArquivo({ doc: '11111111000111', tipo: 'recebidas', rotuloPeriodo: '20260101-20260630' }), 'NFSe_11111111000111_recebidas_20260101-20260630.xlsx');
});
