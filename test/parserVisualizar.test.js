const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, doc, chave } = require('./ajuda.js');
const { parsearVisualizar, extrairCampos } = require('../lib/parserVisualizar.js');

test('lê todos os campos pedidos da tela Visualizar', () => {
  const d = parsearVisualizar(fixture('visualizar.html'));
  assert.deepEqual(d, {
    chave: '35999992211111111000111000000000010126121234567893',
    numero: '101',
    situacaoTexto: '107 - NFS-e do MEI Gerada',
    situacao: 'normal',
    municipioEmissor: 'Exemplópolis/SP',
    dataEmissao: '2026-12-01',
    dpsNumero: '41',
    dpsSerie: '900',
    prestadorDoc: '11111111000111',
    prestadorNome: 'PLANO DE SAUDE TESTE LTDA',
    tomadorDoc: '22222222000112',
    tomadorNome: 'EMPRESA EXEMPLO LTDA',
    municipioPrestacao: 'Exemplópolis/SP',
    codigoTribNacional: '990101',
    descricaoTribNacional: 'Serviço fictício da tabela nacional, para testes.',
    codigoNBS: '199999999',
    descricaoServico: 'Serviço fictício para testes.',
    tributacaoIssqn: '1 - Operação Tributável',
    municipioIncidencia: 'Exemplópolis/SP',
    valorServico: 1500,
    descontos: 0,
    deducoes: 0,
    baseCalculo: 0,
    aliquota: 0,
    valorIss: 0,
    issRetido: false,
    issRetencaoTexto: '1 - Não Retido',
    irrf: 0,
    contribSociaisRetidas: 0,
    inssRetido: 0,
    retencoesFederais: 0,
    valorLiquido: 1500,
  });
});

test('rótulos repetidos são separados pela seção', () => {
  const campos = extrairCampos(fixture('visualizar.html'));
  const numeros = campos.filter((c) => c.rotulo === 'Número');
  assert.deepEqual(numeros.map((c) => [c.secao, c.valor]), [['Informações da NFS-e', '101'], ['Informações da DPS', '41']]);
});

/** Monta uma tela Visualizar mínima com os campos dados (mesma estrutura do portal). */
function tela(secoes) {
  const corpo = Object.entries(secoes).map(([titulo, campos]) => `
    <div class="panel panel-default panelExterno"><h3 class="panel-title">${titulo}</h3><div class="panel-body">
    ${Object.entries(campos).map(([r, v]) => `<div class="form-group"><label class="control-label"><span>${r}</span></label>`
      + `<div class="input-group"><span class="input-group-addon">R$</span><span class="form-control-static texto numero">${v}</span></div></div>`).join('')}
    </div></div>`).join('');
  return doc(`<html><body>${corpo}</body></html>`);
}

test('ISS retido, tomador pessoa física e retenções federais', () => {
  const d = parsearVisualizar(tela({
    'Informações da NFS-e': { 'Chave de acesso': chave(42, '2601', '11111111000111', '3550308'), Número: '42', Situação: '100 - NFS-e Gerada' },
    'Tomador/Adquirente': { CPF: '123.456.789-01', 'Nome/Razão Social': 'FULANO DE TAL' },
    ISSQN: { 'Valor do Serviço': '10.000,00', 'Base de Cálculo': '10.000,00', Alíquota: '5,00', 'Valor do ISSQN': '500,00', Retenção: '2 - Retido pelo Tomador' },
    'Outros Tributos': { IRRF: '150,00', 'Contribuições Sociais - Retidas': '465,00', 'Contribuição Previdenciária - Retida': '1.100,00' },
    'Valores totais da NFS-e': { 'Valor Líquido': '7.785,00' },
  }));
  assert.equal(d.tomadorDoc, '12345678901');
  assert.equal(d.tomadorNome, 'FULANO DE TAL');
  assert.equal(d.aliquota, 5);
  assert.equal(d.valorIss, 500);
  assert.equal(d.issRetido, true);
  assert.equal(d.retencoesFederais, 1715);
  assert.equal(d.valorLiquido, 7785);
  assert.equal(d.prestadorDoc, null, 'seção ausente vira null');
});

test('nota cancelada na tela Visualizar', () => {
  const d = parsearVisualizar(tela({
    'Informações da NFS-e': { 'Chave de acesso': chave(42, '2601', '11111111000111', '3550308'), Situação: '102 - NFS-e Cancelada' },
  }));
  assert.equal(d.situacao, 'cancelada');
});

test('página sem chave de acesso (ex.: captcha ou login) devolve null', () => {
  assert.equal(parsearVisualizar(doc('<div id="hcaptcha-container"></div>')), null);
});
