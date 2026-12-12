/* Lê a página de listagem do Emissor Nacional ("NFS-e Emitidas" ou
 * "NFS-e Recebidas") e devolve as linhas da tabela.
 *
 * Estrutura observada (dez/2026):
 *   table tbody tr                      uma nota por linha
 *     [data-situacao] [data-valor]      só em Emitidas
 *     td.td-data | td.td-datahora       "01/12/2026" (Emitidas) | "16/11/26 17:15" (Recebidas)
 *     td.td-competencia                 "12/2026"
 *     td.td-texto-grande > div          <span class="cnpj">…</span> - NOME
 *                                       (o servidor manda só os dígitos; o JS do portal
 *                                       formata depois, então a página salva com Ctrl+S
 *                                       mostra 00.000.000/0000-00 e o fetch, 00000000000000)
 *     td.td-center                      município emissor (só Emitidas)
 *     td.td-valor                       "1.000,00"
 *     td.td-situacao img                tooltip em data-original-title
 *     div.list-group.menu-content a     /Notas/Visualizar/Index/{chave}, /Notas/Download/NFSe/{chave}
 *   div.paginacao div.descricao         "Total de 2 registros"
 *   span.sem-registros                  quando não há notas
 */
(function (raiz, fabrica) {
  const comum = typeof module === 'object' && module.exports ? require('./comum.js') : raiz.NFSe.comum;
  const mod = fabrica(comum);
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (raiz.NFSe = raiz.NFSe || {}).parserTabela = mod;
})(globalThis, function (comum) {
  'use strict';
  const { texto, numeroBR, dataBR, competenciaBR, classificarSituacao, chaveDe, soDigitos } = comum;

  // CNPJ/CPF formatado ou só com dígitos (14 ou 11)
  const RE_DOC = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|(?<!\d)\d{14}(?!\d)|(?<!\d)\d{11}(?!\d)/;

  /** Documento e nome da coluna "Emitida para"/"Emitida por". */
  function lerContraparte(td) {
    if (!td) return { doc: '', nome: '' };
    const bruto = texto(td);
    const span = td.querySelector('span.cnpj, span.cpf, span.cnpjcpf, span.documento');
    const docTexto = span && /\d{11}/.test(soDigitos(texto(span))) ? texto(span) : (bruto.match(RE_DOC) || [])[0];
    const doc = docTexto ? soDigitos(docTexto) : '';
    const resto = docTexto ? bruto.slice(bruto.indexOf(docTexto) + docTexto.length) : bruto;
    return { doc, nome: resto.replace(/^[\s-]+/, '').trim() };
  }

  function lerLinha(tr) {
    const links = [...tr.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
    const chave = chaveDe(links.find((h) => /\/Notas\/Visualizar\/Index\//.test(h)))
      || chaveDe(links.find((h) => /\/Download\/NFSe\//.test(h)));
    if (!chave) return null;

    const tdData = tr.querySelector('td.td-data, td.td-datahora');
    const img = tr.querySelector('td.td-situacao img');
    const situacao = classificarSituacao(
      tr.getAttribute('data-situacao'),
      img && (img.getAttribute('data-original-title') || img.getAttribute('title') || img.getAttribute('alt')),
      img && img.getAttribute('src'),
    );
    const contraparte = lerContraparte(tr.querySelector('td.td-texto-grande'));
    const valorAttr = tr.getAttribute('data-valor');

    return {
      chave,
      dataEmissao: dataBR(texto(tdData)),
      competencia: competenciaBR(texto(tr.querySelector('td.td-competencia'))),
      contraparteDoc: contraparte.doc,
      contraparteNome: contraparte.nome,
      municipioEmissor: texto(tr.querySelector('td.td-center')) || null,
      valor: numeroBR(valorAttr != null && valorAttr !== '' ? valorAttr : texto(tr.querySelector('td.td-valor'))),
      situacao: situacao.codigo,
      situacaoRotulo: situacao.rotulo,
      ativa: situacao.ativa,
    };
  }

  /**
   * @param {Document} doc página já convertida (DOMParser)
   * @returns {{reconhecida:boolean, total:number|null, linhas:object[], mensagem:string|null, usuario:{doc:string,nome:string}}}
   *   reconhecida=false quando a página não é a listagem (ex.: tela de login).
   */
  function parsearListagem(doc) {
    const reconhecida = !!(doc.querySelector('#formFiltros') || doc.querySelector('div.paginacao') || doc.querySelector('table tbody'));
    const semRegistros = doc.querySelector('.sem-registros');
    const erro = doc.querySelector('.field-validation-error');
    const descricao = texto(doc.querySelector('div.paginacao .descricao'));
    const total = descricao ? Number(soDigitos(descricao)) : (semRegistros ? 0 : null);

    const linhas = [...doc.querySelectorAll('table tbody tr')]
      .filter((tr) => !tr.closest('.modal'))
      .map(lerLinha)
      .filter(Boolean);

    return {
      reconhecida,
      total,
      linhas,
      mensagem: texto(erro) || texto(semRegistros) || null,
      usuario: lerUsuario(doc),
    };
  }

  /** CNPJ/CPF e nome de quem está logado (ou representado), do cabeçalho. */
  function lerUsuario(doc) {
    const insc = [...doc.querySelectorAll('.perfil .inscricao')].map(texto).find((t) => RE_DOC.test(t)) || '';
    const m = insc.match(RE_DOC);
    return {
      doc: m ? soDigitos(m[0]) : '',
      nome: texto(doc.querySelector('.perfil .nome')).replace(/^[\d.]{8,10}\s+/, ''),
    };
  }

  return { parsearListagem, lerUsuario };
});
