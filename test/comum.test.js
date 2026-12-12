const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../lib/comum.js');

test('numeroBR lê o formato brasileiro', () => {
  assert.equal(c.numeroBR('1.000,00'), 1000);
  assert.equal(c.numeroBR(' 315,40 '), 315.4);
  assert.equal(c.numeroBR('R$ 1.234.567,89'), 1234567.89);
  assert.equal(c.numeroBR('0,00'), 0);
  assert.equal(c.numeroBR('268.27'), 268.27, 'formato cru do servidor');
  assert.equal(c.numeroBR('1000.5'), 1000.5);
  assert.equal(c.numeroBR('1.000'), 1000, 'ponto com 3 casas é milhar');
  assert.equal(c.numeroBR('-'), null);
  assert.equal(c.numeroBR(''), null);
});

test('dataBR aceita os formatos do portal', () => {
  assert.equal(c.dataBR('01/12/2026'), '2026-12-01');
  assert.equal(c.dataBR('01/12/2026 às 12:34:48-03:00'), '2026-12-01');
  assert.equal(c.dataBR('16/11/26 17:15'), '2026-11-16'); // Recebidas: ano com 2 dígitos
  assert.equal(c.dataBR('sem data'), null);
  assert.equal(c.competenciaBR('12/2026'), '2026-12');
});

test('janelas de no máximo 30 dias cobrem o ano inteiro sem buraco nem sobreposição', () => {
  const j = c.janelas('2026-01-01', '2026-12-31');
  assert.equal(j.length, 13); // 365 dias / 30
  assert.deepEqual(j[0], { inicio: '01/01/2026', fim: '30/01/2026' });
  assert.deepEqual(j[1], { inicio: '31/01/2026', fim: '01/03/2026' });
  assert.deepEqual(j.at(-1), { inicio: '27/12/2026', fim: '31/12/2026' });
  const ms = (br) => { const [d, m, a] = br.split('/'); return Date.UTC(+a, m - 1, +d); };
  for (let i = 0; i < j.length; i += 1) {
    const dias = (ms(j[i].fim) - ms(j[i].inicio)) / 86400000 + 1;
    assert.ok(dias >= 1 && dias <= 30, `janela ${i} com ${dias} dias`);
    if (i) assert.equal(ms(j[i].inicio) - ms(j[i - 1].fim), 86400000, 'janelas contíguas');
  }
  assert.deepEqual(c.janelas('2026-02-10', '2026-02-10'), [{ inicio: '10/02/2026', fim: '10/02/2026' }]);
  assert.equal(c.janelas('2024-01-01', '2024-12-31').length, 13); // ano bissexto: 366 dias
  assert.throws(() => c.janelas('2026-02-10', '2026-01-10'));
});

test('classificarSituacao reconhece canceladas e substituídas', () => {
  assert.equal(c.classificarSituacao('P107_NFSE_MEI_GERADA', 'NFS-e emitida').codigo, 'normal');
  assert.equal(c.classificarSituacao(null, 'NFS-e Gerada').codigo, 'normal');
  assert.deepEqual(c.classificarSituacao(null, 'NFS-e cancelada', 'tb-cancelada.svg'), { codigo: 'cancelada', rotulo: 'Cancelada', ativa: false });
  assert.equal(c.classificarSituacao('P105_NFSE_SUBSTITUIDA').codigo, 'substituida');
  assert.equal(c.classificarSituacao('P105_NFSE_SUBSTITUIDA').ativa, false);
  assert.equal(c.classificarSituacao(null, 'NFS-e emitida em substituição à outra NFS-e').codigo, 'substituta');
  assert.equal(c.classificarSituacao(null, null, 'tb-subs.svg').ativa, true);
});

test('lerChave decompõe a chave de acesso de 50 dígitos', () => {
  const k = c.lerChave('35999992211111111000111000000000010126121234567893');
  assert.deepEqual(k, { municipio: '3599999', emitenteDoc: '11111111000111', numero: '101', anoMes: '2026-12' });
  assert.equal(c.lerChave('123'), null);
  assert.equal(c.chaveDe('/Notas/Visualizar/Index/35999992211111111000111000000000010126121234567893'), '35999992211111111000111000000000010126121234567893');
  assert.equal(c.chaveDe('/Notas/x/123'), null);
});

test('formatarDoc formata CNPJ e CPF', () => {
  assert.equal(c.formatarDoc('11111111000111'), '11.111.111/0001-11');
  assert.equal(c.formatarDoc('12345678901'), '123.456.789-01');
});
