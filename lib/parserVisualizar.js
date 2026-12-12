/* Lê a tela "Visualizar" de uma NFS-e (/EmissorNacional/Notas/Visualizar/Index/{chave}).
 *
 * A tela é gerada pelo portal a partir do XML da nota (XSLT do leiaute
 * nacional) e não exige captcha, ao contrário do download do XML.
 * Estrutura observada (dez/2026):
 *   div.panel > h3.panel-title                    seção ("Informações da NFS-e", "ISSQN"…)
 *     div.form-group > label.control-label        rótulo ("Valor do Serviço")
 *                    > span.form-control-static   valor, direto ou dentro de div.input-group
 * Rótulos se repetem entre seções ("Número", "CNPJ"), por isso a busca é
 * sempre por seção + rótulo.
 */
(function (raiz, fabrica) {
  const comum = typeof module === 'object' && module.exports ? require('./comum.js') : raiz.NFSe.comum;
  const mod = fabrica(comum);
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (raiz.NFSe = raiz.NFSe || {}).parserVisualizar = mod;
})(globalThis, function (comum) {
  'use strict';
  const { normalizar, texto, numeroBR, dataBR, soDigitos, chaveDe, classificarSituacao } = comum;

  /** Todos os pares seção/rótulo/valor da tela, na ordem em que aparecem. */
  function extrairCampos(doc) {
    const campos = [];
    for (const grupo of doc.querySelectorAll('.form-group')) {
      const label = grupo.querySelector('label');
      const valor = grupo.querySelector('.form-control-static');
      if (!label || !valor) continue;
      // sobe pelos painéis até achar um com título próprio
      let titulo = null;
      for (let p = grupo.closest('.panel'); p && !titulo; p = p.parentElement && p.parentElement.closest('.panel')) {
        titulo = [...p.children].find((c) => c.classList.contains('panel-title') || c.classList.contains('panel-heading'));
      }
      campos.push({ secao: texto(titulo), rotulo: texto(label), valor: texto(valor) });
    }
    return campos;
  }

  /**
   * Procura o valor de um rótulo dentro das seções que começam com `secao`.
   * Aceita vários rótulos alternativos; compara sem acento e sem caixa.
   * Valor "-" (o portal usa para vazio) vira null.
   */
  function criarBusca(campos) {
    const lista = campos.map((c) => ({ ...c, s: normalizar(c.secao), r: normalizar(c.rotulo) }));
    return function campo(secao, ...rotulos) {
      const s = normalizar(secao);
      for (const rot of rotulos) {
        const r = rot instanceof RegExp ? rot : normalizar(rot);
        const achado = lista.find((c) => c.s.startsWith(s) && (r instanceof RegExp ? r.test(c.r) : c.r === r));
        if (achado) return achado.valor === '-' || achado.valor === '' ? null : achado.valor;
      }
      return null;
    };
  }

  /** "990101 - Descrição do serviço…" → { codigo: "990101", descricao: "Descrição do serviço…" } */
  function separarCodigo(s) {
    if (!s) return { codigo: null, descricao: null };
    const m = s.match(/^\s*([\d.]+)\s*-\s*(.*)$/);
    return m ? { codigo: m[1], descricao: m[2].trim() } : { codigo: null, descricao: s };
  }

  const somar = (...v) => (v.some((x) => x != null) ? v.reduce((a, x) => a + (x || 0), 0) : null);

  /**
   * @param {Document} doc
   * @returns {object|null} null quando a página não é a tela Visualizar.
   */
  function parsearVisualizar(doc) {
    const campos = extrairCampos(doc);
    const campo = criarBusca(campos);
    const chave = chaveDe(campo('Informacoes da NFS-e', 'Chave de acesso'));
    if (!chave) return null;

    const num = (secao, ...rotulos) => numeroBR(campo(secao, ...rotulos));
    const trib = separarCodigo(campo('Servico Prestado', 'Codigo de Tributacao Nacional'));
    const retencao = campo('ISSQN', 'Retencao', 'Retencao do ISSQN');
    const situacaoTexto = campo('Informacoes da NFS-e', 'Situacao');

    const prestadorDoc = campo('Prestador', 'CNPJ', 'CPF', 'NIF');
    const tomadorDoc = campo('Tomador', 'CNPJ', 'CPF', 'NIF');

    const irrf = num('Outros Tributos', 'IRRF');
    const csrf = num('Outros Tributos', 'Contribuicoes Sociais - Retidas');
    const inss = num('Outros Tributos', 'Contribuicao Previdenciaria - Retida');

    return {
      chave,
      numero: campo('Informacoes da NFS-e', 'Numero'),
      situacaoTexto,
      situacao: situacaoTexto ? classificarSituacao(situacaoTexto).codigo : null,
      municipioEmissor: campo('Informacoes da NFS-e', 'Municipio Emissor'),
      dataEmissao: dataBR(campo('Informacoes da DPS', 'Data de emissao')) || dataBR(campo('Informacoes da NFS-e', 'Data de geracao')),
      dpsNumero: campo('Informacoes da DPS', 'Numero'),
      dpsSerie: campo('Informacoes da DPS', 'Serie'),

      prestadorDoc: prestadorDoc ? soDigitos(prestadorDoc) || prestadorDoc : null,
      // MEI: a razão social começa com a raiz do CNPJ ("12.345.678 NOME" ou "12345678 NOME")
      prestadorNome: (campo('Prestador', 'Razao Social', 'Nome/Razao Social', 'Nome') || '').replace(/^(\d{2}\.\d{3}\.\d{3}|\d{8})\s+/, '') || null,
      tomadorDoc: tomadorDoc ? soDigitos(tomadorDoc) || tomadorDoc : null,
      tomadorNome: campo('Tomador', 'Nome/Razao Social', 'Razao Social', 'Nome'),

      municipioPrestacao: campo('Servico Prestado', 'Municipio'),
      codigoTribNacional: trib.codigo,
      descricaoTribNacional: trib.descricao,
      codigoNBS: separarCodigo(campo('Servico Prestado', /^ITEM DA NBS/)).codigo,
      descricaoServico: campo('Servico Prestado', 'Descricao do servico'),

      tributacaoIssqn: campo('ISSQN', 'Tributacao do ISSQN'),
      municipioIncidencia: campo('ISSQN', 'Municipio de Incidencia'),
      valorServico: num('ISSQN', 'Valor do Servico'),
      descontos: somar(num('ISSQN', 'Desconto incondicionado'), num('ISSQN', 'Desconto condicionado')),
      deducoes: num('ISSQN', /DEDUC|REDUC/, 'Total Ajustes BC ISSQN'),
      baseCalculo: num('ISSQN', 'Base de Calculo'),
      aliquota: num('ISSQN', 'Aliquota'),
      valorIss: num('ISSQN', 'Valor do ISSQN'),
      issRetido: retencao ? !/NAO RETIDO/.test(normalizar(retencao)) : null,
      issRetencaoTexto: retencao,

      irrf,
      contribSociaisRetidas: csrf, // PIS + COFINS + CSLL retidos, somados pelo leiaute 1.01
      inssRetido: inss,
      retencoesFederais: somar(irrf, csrf, inss),
      valorLiquido: num('Valores totais', 'Valor Liquido'),
    };
  }

  return { parsearVisualizar, extrairCampos };
});
