const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, listagemSintetica, chave } = require('./ajuda.js');
const { Diagnostico, anonimizar, assinaturaPagina, situacoesDaListagem, formatoDasLinhas, marcacaoPaginacao } = require('../lib/diagnostico.js');

// Nomes e documentos fictícios que estão nas fixtures: nada disso pode ir para o diagnóstico.
const DADOS_DE_NOTA = /EMPRESA|CLIENTE FICTICIO|ACADEMIA MODELO|PLANO DE SAUDE|USUARIO FICTICIA|RUA FICTICIA|exemplo\.com|\d{50}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|1\.500,00|4\.250,00|315,40|Exemplópolis/;

test('anonimizar mascara chave, CNPJ, CPF e e-mail', () => {
  const t = anonimizar(`/Visualizar/Index/${chave(20)} 11.111.111/0001-11 11111111000111 111.111.111-20 12345678901 11.111.111 EMPRESA a@b.com.br`);
  assert.equal(t, '/Visualizar/Index/<chave> <cnpj> <cnpj> <cpf> <cpf> <raiz-cnpj> EMPRESA <email>');
  assert.equal(anonimizar('datainicio=01/01/2026&pg=2 → 200 (340 ms)'), 'datainicio=01/01/2026&pg=2 → 200 (340 ms)');
});

test('assinatura das páginas reais não leva nomes, valores nem documentos', () => {
  for (const nome of ['emitidas.html', 'emitidas_filtro_aberto.html', 'recebidas.html', 'recebidas_filtro_aberto.html', 'visualizar.html']) {
    const a = assinaturaPagina(fixture(nome), { url: 'https://www.nfse.gov.br/EmissorNacional/Notas/Emitidas?pg=1', status: 200, html: 'x' });
    const json = anonimizar(JSON.stringify(a));
    assert.doesNotMatch(json, DADOS_DE_NOTA, `${nome}: ${json.match(DADOS_DE_NOTA)?.[0]}`);
    assert.equal(a.caminho, '/EmissorNacional/Notas/Emitidas');
  }
  const v = assinaturaPagina(fixture('visualizar.html'));
  assert.ok(v.secoes.includes('ISSQN'));
  assert.ok(v.rotulos.includes('Valor do Serviço'));
  const e = assinaturaPagina(fixture('emitidas.html'));
  assert.deepEqual(e.classesDaLinha.colunas, ['td-data', 'td-competencia', 'td-texto-grande', 'td-center', 'td-valor', 'td-situacao', 'td-opcoes']);
  assert.ok(e.seletores['#formFiltros']);
});

test('situações e marcação da paginação vêm da página, sem dados de nota', () => {
  const d = listagemSintetica({ n: 2, total: 20, situacoes: { 1: { attr: 'P102_NFSE_CANCELADA', titulo: 'NFS-e cancelada', src: 'tb-cancelada.svg' } } });
  const s = situacoesDaListagem(d);
  assert.ok(s.some((x) => x.includes('P102_NFSE_CANCELADA') && x.includes('tb-cancelada.svg')));
  assert.ok(s.some((x) => x.includes('P107_NFSE_MEI_GERADA')));
  assert.match(marcacaoPaginacao(d), /Total de 20 registros/);
  assert.doesNotMatch(s.join('\n') + marcacaoPaginacao(d), DADOS_DE_NOTA);
});

test('formato das linhas mostra a forma do texto, sem o conteúdo', () => {
  const d = fixture('emitidas.html');
  d.querySelector('span.cnpj').textContent = '22222222000112';
  const [primeira] = formatoDasLinhas(d);
  assert.match(primeira, /td-texto-grande="99999999999999 - A…"/);
  assert.match(primeira, /td-data="99\/99\/9999"/);
  assert.match(primeira, /td-valor="9\.999,99"/);
  assert.doesNotMatch(anonimizar(formatoDasLinhas(fixture('recebidas.html')).join('\n')), DADOS_DE_NOTA);
});

test('relatório: requisições, erros com pilha, observações; tudo mascarado; sobrevive a JSON', () => {
  const diag = new Diagnostico({ extensao: '1.0.0', parametros: { inicio: '2026-01-01' } });
  const r = diag.requisicao({ caminho: `/Notas/Visualizar/Index/${chave(7)} [nota #1]` });
  Object.assign(r, { status: 200, ms: 120, tamanho: 40960, resultado: 'ok' });
  diag.requisicao({ caminho: '/Notas/Emitidas?pg=2', status: 302, redirecionadoPara: '/EmissorNacional/Login', ms: 30 });
  const erro = new Error('A sessão do portal expirou.');
  erro.motivo = 'sessao';
  diag.erro(erro, 'fase listando');
  diag.observar('situação (Visualizar)', '107 - NFS-e do MEI Gerada', '107 - NFS-e do MEI Gerada', null);
  diag.assinatura('teste', fixture('emitidas.html'), { url: 'https://www.nfse.gov.br/EmissorNacional/Notas/Emitidas', status: 200, html: 'abc' });

  for (const d of [diag, Diagnostico.deJSON(JSON.parse(JSON.stringify(diag.paraJSON())))]) {
    const t = d.texto({ Estado: { fase: 'interrompido', arquivos: ['NFSe_11111111000111_emitidas_2026.xlsx'] } });
    assert.match(t, /\/Notas\/Visualizar\/Index\/<chave> \[nota #1\] → 200 \(120 ms, 40 KB\)  ok/);
    assert.match(t, /\/Notas\/Emitidas\?pg=2 → 302 ⇒ \/EmissorNacional\/Login/);
    assert.match(t, /Erros \(1\)[\s\S]*\[fase listando\] Error\/sessao: A sessão do portal expirou\./);
    assert.match(t, /at /, 'pilha do erro');
    assert.match(t, /situação \(Visualizar\):\n {2}- 107 - NFS-e do MEI Gerada\n/);
    assert.match(t, /NFSe_<cnpj>_emitidas_2026\.xlsx/);
    assert.match(t, /Páginas não reconhecidas \(1\)/);
    assert.doesNotMatch(t, DADOS_DE_NOTA);
  }
});

test('limita o tamanho: requisições antigas são descartadas e contadas', () => {
  const diag = new Diagnostico();
  for (let i = 0; i < 3005; i += 1) diag.requisicao({ caminho: `/x/${i}` });
  assert.equal(diag.requisicoes.length, 3000);
  assert.equal(diag.descartadas, 5);
  assert.match(diag.texto(), /Requisições \(3000, 5 mais antigas descartadas\)/);
});
