const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, listagemSintetica } = require('./ajuda.js');
const { parsearListagem } = require('../lib/parserTabela.js');

test('Emitidas: lê as linhas, o total e o usuário', () => {
  const r = parsearListagem(fixture('emitidas.html'));
  assert.equal(r.reconhecida, true);
  assert.equal(r.total, 2);
  assert.equal(r.linhas.length, 2);
  assert.deepEqual(r.linhas[0], {
    chave: '35999992211111111000111000000000010126121234567893',
    dataEmissao: '2026-12-01',
    competencia: '2026-12',
    contraparteDoc: '22222222000112',
    contraparteNome: 'EMPRESA EXEMPLO LTDA',
    municipioEmissor: 'Exemplópolis/SP',
    valor: 1500,
    situacao: 'normal',
    situacaoRotulo: 'Normal',
    ativa: true,
  });
  assert.equal(r.linhas[1].valor, 4250);
  assert.deepEqual(r.usuario, { doc: '11111111000111', nome: 'EMPRESA DO USUARIO FICTICIA' });
});

test('Emitidas com o modal de filtro aberto dá o mesmo resultado', () => {
  assert.deepEqual(parsearListagem(fixture('emitidas_filtro_aberto.html')).linhas, parsearListagem(fixture('emitidas.html')).linhas);
});

test('Recebidas: data com hora e ano de 2 dígitos, sem município, situação pelo ícone', () => {
  const r = parsearListagem(fixture('recebidas.html'));
  assert.equal(r.total, 1);
  const [l] = r.linhas;
  assert.equal(l.chave, '35999991244444444000114000000000010326111234567892');
  assert.equal(l.dataEmissao, '2026-11-16');
  assert.equal(l.competencia, '2026-11');
  assert.equal(l.contraparteDoc, '44444444000114');
  assert.equal(l.contraparteNome, 'ACADEMIA MODELO LTDA');
  assert.equal(l.municipioEmissor, null);
  assert.equal(l.valor, 315.4);
  assert.equal(l.situacao, 'normal');
  assert.deepEqual(parsearListagem(fixture('recebidas_filtro_aberto.html')).linhas, r.linhas);
});

test('HTML cru do servidor: CNPJ só com dígitos (o JS do portal formata depois)', () => {
  for (const base of ['emitidas.html', 'recebidas.html']) {
    const d = fixture(base);
    d.querySelectorAll('span.cnpj').forEach((sp) => { sp.textContent = sp.textContent.replace(/\D/g, ''); });
    const formatado = parsearListagem(fixture(base)).linhas;
    assert.deepEqual(parsearListagem(d).linhas, formatado, base);
  }
  const { doc } = require('./ajuda.js');
  const cpf = doc(`<table><tbody><tr><td class="td-texto-grande"><div><span class="cpf">12345678901</span> - FULANO DE TAL</div></td>
    <td><a href="/EmissorNacional/Notas/Visualizar/Index/35999992211111111000111000000000010126121234567893">v</a></td></tr></tbody></table>`);
  const [l] = parsearListagem(cpf).linhas;
  assert.equal(l.contraparteDoc, '12345678901');
  assert.equal(l.contraparteNome, 'FULANO DE TAL');
});

test('página cheia (15 linhas) com total maior indica que há mais páginas', () => {
  const r = parsearListagem(listagemSintetica({ n: 15, total: 17 }));
  assert.equal(r.total, 17);
  assert.equal(r.linhas.length, 15);
  assert.equal(new Set(r.linhas.map((l) => l.chave)).size, 15);
});

test('canceladas e substituídas são marcadas como inativas', () => {
  const r = parsearListagem(listagemSintetica({
    n: 3,
    total: 3,
    situacoes: {
      1: { attr: 'P102_NFSE_CANCELADA', titulo: 'NFS-e cancelada', src: 'tb-cancelada.svg' },
      2: { attr: 'P105_NFSE_SUBSTITUIDA', titulo: 'NFS-e substituída por outra NFS-e' },
    },
  }));
  assert.deepEqual(r.linhas.map((l) => [l.situacao, l.ativa]), [['normal', true], ['cancelada', false], ['substituida', false]]);
});

test('Recebidas canceladas são reconhecidas só pelo ícone', () => {
  const r = parsearListagem(listagemSintetica({
    base: 'recebidas.html', n: 1, total: 1, situacoes: { 0: { titulo: 'NFS-e cancelada', src: 'tb-cancelada.svg' } },
  }));
  assert.equal(r.linhas[0].situacao, 'cancelada');
});

test('sem registros: total 0 e mensagem', () => {
  const r = parsearListagem(listagemSintetica({ n: 0, semRegistros: true }));
  assert.equal(r.reconhecida, true);
  assert.equal(r.total, 0);
  assert.equal(r.linhas.length, 0);
  assert.equal(r.mensagem, 'Nenhum registro encontrado.');
});

test('página que não é a listagem (ex.: login) não é reconhecida', () => {
  const { doc } = require('./ajuda.js');
  const r = parsearListagem(doc('<html><body><form action="/EmissorNacional/Login"><input type="password"></form></body></html>'));
  assert.equal(r.reconhecida, false);
  assert.equal(r.linhas.length, 0);
});
