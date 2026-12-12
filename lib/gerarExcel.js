/* Monta a planilha .xlsx com ExcelJS, no próprio navegador.
 * Abas: "Notas", "Resumo por mês" e "Resumo por tomador" (ou "por prestador",
 * nas recebidas). Canceladas e substituídas aparecem destacadas e ficam fora
 * dos totais. */
(function (raiz, fabrica) {
  const comum = typeof module === 'object' && module.exports ? require('./comum.js') : raiz.NFSe.comum;
  const mod = fabrica(comum);
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (raiz.NFSe = raiz.NFSe || {}).gerarExcel = mod;
})(globalThis, function (comum) {
  'use strict';
  const { lerChave, formatarDoc } = comum;

  const FMT = {
    data: 'dd/mm/yyyy',
    competencia: 'mm/yyyy',
    moeda: '#,##0.00', // o Excel em português mostra 1.234,56
    pct: '0.00',
    int: '0',
    texto: '@',
  };
  const COR_CABECALHO = 'FFDDEBDF';
  const COR_CANCELADA = 'FFFCE4E4';
  const COR_FONTE_CANCELADA = 'FF9C0006';
  const COR_TOTAL = 'FFF2F2F2';

  /* ---------- dados ---------- */

  const dataUTC = (iso) => (iso ? new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) || 1)) : null);
  const arred = (n) => Math.round(n * 100) / 100;

  /**
   * Junta a linha da listagem com o detalhe (se houver) num registro plano.
   * @param {object} n { tipo, ...linha da listagem, detalhe? }
   * @param {{doc:string,nome:string}} usuario quem está logado (o "outro lado" da nota)
   */
  function registro(n, usuario) {
    const d = n.detalhe || {};
    const chave = lerChave(n.chave) || {};
    const emitida = n.tipo === 'emitidas';
    const prestadorDoc = d.prestadorDoc || (emitida ? usuario.doc || chave.emitenteDoc : n.contraparteDoc || chave.emitenteDoc);
    const prestadorNome = d.prestadorNome || (emitida ? usuario.nome : n.contraparteNome);
    const tomadorDoc = d.tomadorDoc || (emitida ? n.contraparteDoc : usuario.doc);
    const tomadorNome = d.tomadorNome || (emitida ? n.contraparteNome : usuario.nome);
    const competencia = n.competencia || (n.dataEmissao || '').slice(0, 7) || null;
    return {
      ativa: n.ativa !== false,
      situacao: n.situacaoRotulo || 'Normal',
      situacaoCodigo: n.situacao || 'normal',
      numero: d.numero ? Number(d.numero) : chave.numero ? Number(chave.numero) : null,
      dataEmissao: dataUTC(d.dataEmissao || n.dataEmissao),
      competencia: competencia ? dataUTC(`${competencia}-01`) : null,
      competenciaChave: competencia,
      prestadorDoc: prestadorDoc ? formatarDoc(prestadorDoc) : '',
      prestadorNome: prestadorNome || '',
      tomadorDoc: tomadorDoc ? formatarDoc(tomadorDoc) : '',
      tomadorNome: tomadorNome || '',
      municipioEmissor: d.municipioEmissor || n.municipioEmissor || '',
      valorServico: d.valorServico ?? n.valor ?? null,
      dpsSerie: d.dpsSerie || '',
      dpsNumero: d.dpsNumero || '',
      municipioIncidencia: d.municipioIncidencia || '',
      codigoTribNacional: d.codigoTribNacional || '',
      descricaoTribNacional: d.descricaoTribNacional || '',
      descricaoServico: d.descricaoServico || '',
      descontos: d.descontos ?? null,
      deducoes: d.deducoes ?? null,
      baseCalculo: d.baseCalculo ?? null,
      aliquota: d.aliquota ?? null,
      valorIss: d.valorIss ?? null,
      issRetido: d.issRetido == null ? '' : d.issRetido ? 'Sim' : 'Não',
      issRetidoValor: d.issRetido ? d.valorIss || 0 : 0,
      irrf: d.irrf ?? null,
      contribSociaisRetidas: d.contribSociaisRetidas ?? null,
      inssRetido: d.inssRetido ?? null,
      retencoesFederais: d.retencoesFederais ?? null,
      valorLiquido: d.valorLiquido ?? null,
      chave: n.chave,
      detalhada: !!n.detalhe,
    };
  }

  /* ---------- colunas ---------- */

  function colunasNotas(detalhado) {
    const base = [
      { cab: 'Número', campo: 'numero', fmt: 'int', largura: 9 },
      { cab: 'Situação', campo: 'situacao', fmt: 'texto' },
      { cab: 'Data de emissão', campo: 'dataEmissao', fmt: 'data', largura: 13 },
      { cab: 'Competência', campo: 'competencia', fmt: 'competencia', largura: 12 },
      { cab: 'Prestador CNPJ/CPF', campo: 'prestadorDoc', fmt: 'texto', largura: 20 },
      { cab: 'Prestador', campo: 'prestadorNome', fmt: 'texto', max: 45 },
      { cab: 'Tomador CNPJ/CPF', campo: 'tomadorDoc', fmt: 'texto', largura: 20 },
      { cab: 'Tomador', campo: 'tomadorNome', fmt: 'texto', max: 45 },
      { cab: 'Município emissor', campo: 'municipioEmissor', fmt: 'texto' },
      { cab: 'Valor do serviço', campo: 'valorServico', fmt: 'moeda', soma: true },
    ];
    const det = [
      { cab: 'Série DPS', campo: 'dpsSerie', fmt: 'texto' },
      { cab: 'Nº DPS', campo: 'dpsNumero', fmt: 'texto' },
      { cab: 'Município de incidência', campo: 'municipioIncidencia', fmt: 'texto' },
      { cab: 'Cód. tributação nacional', campo: 'codigoTribNacional', fmt: 'texto' },
      { cab: 'Tributação nacional', campo: 'descricaoTribNacional', fmt: 'texto', max: 50 },
      { cab: 'Descrição do serviço', campo: 'descricaoServico', fmt: 'texto', max: 60 },
      { cab: 'Descontos', campo: 'descontos', fmt: 'moeda' },
      { cab: 'Deduções/ajustes BC', campo: 'deducoes', fmt: 'moeda' },
      { cab: 'Base de cálculo', campo: 'baseCalculo', fmt: 'moeda' },
      { cab: 'Alíquota (%)', campo: 'aliquota', fmt: 'pct' },
      { cab: 'ISS', campo: 'valorIss', fmt: 'moeda' },
      { cab: 'ISS retido', campo: 'issRetido', fmt: 'texto' },
      { cab: 'IRRF retido', campo: 'irrf', fmt: 'moeda' },
      { cab: 'PIS/COFINS/CSLL retidos', campo: 'contribSociaisRetidas', fmt: 'moeda' },
      { cab: 'INSS retido', campo: 'inssRetido', fmt: 'moeda' },
      { cab: 'Total retenções federais', campo: 'retencoesFederais', fmt: 'moeda' },
      { cab: 'Valor líquido', campo: 'valorLiquido', fmt: 'moeda' },
    ];
    return [...base, ...(detalhado ? det : []), { cab: 'Chave de acesso', campo: 'chave', fmt: 'texto', largura: 54 }];
  }

  /* ---------- formatação ---------- */

  function estilizarCabecalho(ws, n) {
    const row = ws.getRow(1);
    row.font = { bold: true };
    row.alignment = { vertical: 'middle', wrapText: true };
    row.height = 30;
    for (let c = 1; c <= n; c += 1) {
      row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_CABECALHO } };
    }
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: n } };
  }

  /** Largura pelo maior conteúdo da coluna (com limites). */
  function ajustarLarguras(ws, colunas, linhas) {
    colunas.forEach((col, i) => {
      if (col.largura) { ws.getColumn(i + 1).width = col.largura; return; }
      let maior = col.cab.length;
      for (const l of linhas) {
        const v = l[col.campo];
        const t = v == null ? '' : typeof v === 'number' ? v.toFixed(2) : String(v);
        maior = Math.max(maior, t.length + (col.fmt === 'moeda' ? 2 : 0));
      }
      ws.getColumn(i + 1).width = Math.min(Math.max(maior + 2, 8), col.max || 40);
    });
  }

  function aplicarFormatos(ws, colunas) {
    colunas.forEach((col, i) => { ws.getColumn(i + 1).numFmt = FMT[col.fmt]; });
  }

  function linhaDeTotal(row, n) {
    row.font = { bold: true };
    for (let c = 1; c <= n; c += 1) {
      row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_TOTAL } };
      row.getCell(c).border = { top: { style: 'thin' } };
    }
  }

  /* ---------- abas ---------- */

  function abaNotas(wb, regs, detalhado) {
    const colunas = colunasNotas(detalhado);
    const ws = wb.addWorksheet('Notas');
    ws.addRow(colunas.map((c) => c.cab));
    for (const r of regs) {
      const row = ws.addRow(colunas.map((c) => (r[c.campo] === '' ? null : r[c.campo])));
      if (!r.ativa) {
        row.font = { color: { argb: COR_FONTE_CANCELADA }, strike: r.situacaoCodigo === 'cancelada' };
        for (let c = 1; c <= colunas.length; c += 1) {
          row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_CANCELADA } };
        }
      }
    }
    aplicarFormatos(ws, colunas);
    estilizarCabecalho(ws, colunas.length);
    ajustarLarguras(ws, colunas, regs);
    return ws;
  }

  function abaResumoMes(wb, regs, detalhado, info) {
    const colunas = [
      { cab: 'Competência', fmt: 'competencia', largura: 13 },
      { cab: 'Notas', fmt: 'int', largura: 8 },
      { cab: 'Canceladas/substituídas', fmt: 'int', largura: 14 },
      { cab: 'Valor total', fmt: 'moeda', largura: 16 },
      ...(detalhado ? [
        { cab: 'ISS', fmt: 'moeda', largura: 14 },
        { cab: 'ISS retido', fmt: 'moeda', largura: 14 },
        { cab: 'Retenções federais', fmt: 'moeda', largura: 16 },
        { cab: 'Valor líquido', fmt: 'moeda', largura: 16 },
      ] : []),
    ];
    const ws = wb.addWorksheet('Resumo por mês');
    ws.addRow(colunas.map((c) => c.cab));

    const porMes = new Map();
    for (const r of regs) {
      const k = r.competenciaChave || 'sem competência';
      if (!porMes.has(k)) porMes.set(k, { notas: 0, inativas: 0, valor: 0, iss: 0, issRetido: 0, ret: 0, liquido: 0 });
      const m = porMes.get(k);
      if (!r.ativa) { m.inativas += 1; continue; }
      m.notas += 1;
      m.valor += r.valorServico || 0;
      m.iss += r.valorIss || 0;
      m.issRetido += r.issRetidoValor || 0;
      m.ret += r.retencoesFederais || 0;
      m.liquido += r.valorLiquido ?? r.valorServico ?? 0;
    }
    const valores = (m) => [m.notas, m.inativas, arred(m.valor),
      ...(detalhado ? [arred(m.iss), arred(m.issRetido), arred(m.ret), arred(m.liquido)] : [])];
    const somar = (lista) => lista.reduce((a, m) => {
      for (const k of Object.keys(a)) a[k] += m[k];
      return a;
    }, { notas: 0, inativas: 0, valor: 0, iss: 0, issRetido: 0, ret: 0, liquido: 0 });

    const meses = [...porMes.keys()].sort();
    const anos = [...new Set(meses.map((k) => k.slice(0, 4)))];
    for (const ano of anos) {
      const doAno = meses.filter((k) => k.startsWith(ano));
      for (const k of doAno) ws.addRow([/^\d{4}-\d{2}$/.test(k) ? dataUTC(`${k}-01`) : k, ...valores(porMes.get(k))]);
      linhaDeTotal(ws.addRow([/^\d{4}$/.test(ano) ? `Total ${ano}` : 'Total', ...valores(somar(doAno.map((k) => porMes.get(k))))]), colunas.length);
    }
    if (anos.length > 1) {
      linhaDeTotal(ws.addRow(['Total geral', ...valores(somar(meses.map((k) => porMes.get(k))))]), colunas.length);
    }

    aplicarFormatos(ws, colunas);
    colunas.forEach((c, i) => { ws.getColumn(i + 1).width = c.largura; });
    estilizarCabecalho(ws, colunas.length);
    ws.autoFilter = undefined; // resumo com linhas de total: filtro atrapalharia

    ws.addRow([]);
    const nota = [
      `Período consultado: ${info.periodo}`,
      'Notas canceladas e substituídas não entram nos totais.',
      detalhado ? 'PIS, COFINS e CSLL retidos aparecem somados, como na própria NFS-e (leiaute nacional 1.01).'
        : 'ISS e retenções só aparecem quando a opção "Detalhar nota a nota" está marcada.',
      `Gerado em ${info.geradoEm} pela extensão NFS-e Relatório (dados processados só no seu navegador).`,
    ];
    for (const t of nota) {
      const row = ws.addRow([t]);
      row.getCell(1).numFmt = '@';
      row.font = { italic: true, color: { argb: 'FF666666' } };
    }
    return ws;
  }

  function abaResumoContraparte(wb, regs, tipo) {
    const emitidas = tipo === 'emitidas';
    const quem = emitidas ? 'Tomador' : 'Prestador';
    const ws = wb.addWorksheet(`Resumo por ${quem.toLowerCase()}`);
    const colunas = [
      { cab: `${quem} CNPJ/CPF`, fmt: 'texto', largura: 20 },
      { cab: quem, fmt: 'texto', largura: 45 },
      { cab: 'Notas', fmt: 'int', largura: 8 },
      { cab: 'Valor total', fmt: 'moeda', largura: 16 },
    ];
    ws.addRow(colunas.map((c) => c.cab));
    const grupos = new Map();
    for (const r of regs.filter((x) => x.ativa)) {
      const doc = emitidas ? r.tomadorDoc : r.prestadorDoc;
      const nome = emitidas ? r.tomadorNome : r.prestadorNome;
      const k = doc || nome || '(não identificado)';
      if (!grupos.has(k)) grupos.set(k, { doc, nome: nome || '(não identificado)', notas: 0, valor: 0 });
      const g = grupos.get(k);
      g.notas += 1;
      g.valor += r.valorServico || 0;
    }
    const lista = [...grupos.values()].sort((a, b) => b.valor - a.valor || a.nome.localeCompare(b.nome));
    for (const g of lista) ws.addRow([g.doc || null, g.nome, g.notas, arred(g.valor)]);
    linhaDeTotal(ws.addRow(['Total', null, lista.reduce((a, g) => a + g.notas, 0),
      arred(lista.reduce((a, g) => a + g.valor, 0))]), colunas.length);
    aplicarFormatos(ws, colunas);
    const maiorNome = Math.max(quem.length, ...lista.map((g) => g.nome.length));
    colunas[1].largura = Math.min(Math.max(maiorNome + 2, 12), 60);
    colunas.forEach((c, i) => { ws.getColumn(i + 1).width = c.largura; });
    estilizarCabecalho(ws, colunas.length);
    ws.autoFilter = undefined;
    return ws;
  }

  /* ---------- API ---------- */

  /**
   * @param {object[]} notas linhas da listagem (com .tipo e, se detalhado, .detalhe)
   * @param {object} opcoes { tipo: 'emitidas'|'recebidas', usuario:{doc,nome}, periodo: texto, agora?: Date }
   * @param {object} ExcelJS a biblioteca (no navegador: globalThis.ExcelJS)
   * @returns {Promise<Uint8Array>} conteúdo do .xlsx
   */
  async function gerarExcel(notas, opcoes, ExcelJS = globalThis.ExcelJS) {
    if (!ExcelJS) throw new Error('ExcelJS não carregado.');
    const usuario = opcoes.usuario || { doc: '', nome: '' };
    const regs = notas
      .filter((n) => n.tipo === opcoes.tipo)
      .map((n) => registro(n, usuario))
      .sort((a, b) => (a.dataEmissao - b.dataEmissao) || ((a.numero || 0) - (b.numero || 0)));
    const detalhado = regs.some((r) => r.detalhada);
    const agora = opcoes.agora || new Date();

    const wb = new ExcelJS.Workbook();
    wb.creator = 'NFS-e Relatório (extensão)';
    wb.created = agora;
    abaNotas(wb, regs, detalhado);
    abaResumoMes(wb, regs, detalhado, {
      periodo: opcoes.periodo || '',
      geradoEm: agora.toLocaleString('pt-BR'),
    });
    abaResumoContraparte(wb, regs, opcoes.tipo);
    const buf = await wb.xlsx.writeBuffer();
    return new Uint8Array(buf);
  }

  /** NFSe_<CNPJ>_<emitidas|recebidas>_<ano ou AAAAMMDD-AAAAMMDD>.xlsx */
  function nomeArquivo({ doc, tipo, rotuloPeriodo }) {
    const limpo = (s) => String(s || '').replace(/[^\w-]+/g, '');
    return `NFSe_${limpo(doc) || 'sem-cnpj'}_${tipo}_${limpo(rotuloPeriodo)}.xlsx`;
  }

  return { gerarExcel, nomeArquivo, registro };
});
