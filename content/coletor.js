/* Coletor: roda dentro da aba do Emissor Nacional (mesma origem, com os
 * cookies da sessão já aberta). Não faz login, não lê senha nem certificado.
 *
 * Fluxo:
 *   1. divide o período em janelas de 30 dias (limite do filtro do portal);
 *   2. para cada janela, pede a listagem igual ao filtro do portal
 *      (GET /Notas/Emitidas|Recebidas?busca=&datainicio=…&datafim=…&pg=N)
 *      e segue as páginas;
 *   3. deduplica pela chave de acesso;
 *   4. se pedido, abre a tela Visualizar de cada nota (sem captcha) e lê os detalhes;
 *   5. gera o .xlsx aqui mesmo e pede ao service worker para baixar.
 * Nunca chama as rotas /Download/ (essas exigem captcha).
 * O popup só conversa com este script por mensagens; fechar o popup não para a coleta.
 *
 * Versão: o popup manda a impressão digital dos arquivos da extensão
 * (acao 'versao'). Se a extensão for atualizada sem recarregar a aba, o
 * popup vê a diferença e pede a este coletor para se desligar ('desligar'),
 * desde que não esteja no meio de uma coleta, e injeta o novo. */
(() => {
  'use strict';
  if (globalThis.__nfseColetor?.ativo) return;

  const { comum, parserTabela, parserVisualizar, gerarExcel, diagnostico } = globalThis.NFSe;
  const BASE = `${location.origin}/EmissorNacional`;
  const MAX_LOG = 300;
  const MAX_PAGINAS = 400; // por janela; 400 × 15 = 6.000 notas em 30 dias
  const TIPOS = { emitidas: 'Emitidas', recebidas: 'Recebidas' };
  const CHAVE_DIAG = 'nfse-relatorio:diagnostico'; // sessionStorage da aba: sobrevive a um F5
  const CAMPOS_ESPERADOS = ['numero', 'dataEmissao', 'prestadorDoc', 'valorServico', 'baseCalculo', 'aliquota', 'valorIss',
    'valorLiquido', 'municipioIncidencia', 'codigoTribNacional', 'descricaoServico', 'issRetencaoTexto'];

  class Interrupcao extends Error {
    constructor(motivo, mensagem) { super(mensagem); this.motivo = motivo; }
  }

  let estado = novoEstado();
  let pedidoCancelar = false;
  let versao = null;
  let diag = novoDiagnostico();
  const anterior = carregarDiagnosticoAnterior();

  function novoDiagnostico(parametros = null) {
    return new diagnostico.Diagnostico({
      extensao: chrome.runtime.getManifest().version,
      navegador: navigator.userAgent,
      idioma: navigator.language,
      pagina: location.pathname,
      parametros,
    });
  }

  /* ---------- diagnóstico persistente ---------- */

  function salvarDiagnostico() {
    try {
      // já anonimizado: nem no armazenamento da aba ficam chaves ou documentos
      sessionStorage.setItem(CHAVE_DIAG, diagnostico.anonimizar(JSON.stringify({
        salvoEm: new Date().toISOString(), diag: diag.paraJSON(), estado: resumoDiagnostico(), log: textoDoLog(),
      })));
    } catch (_) { /* cota cheia ou storage bloqueado: segue sem persistir */ }
  }

  function carregarDiagnosticoAnterior() {
    try {
      const salvo = JSON.parse(sessionStorage.getItem(CHAVE_DIAG) || 'null');
      if (!salvo) return null;
      return diagnostico.Diagnostico.deJSON(salvo.diag).texto({ Estado: salvo.estado, Registro: salvo.log })
        .replace(/^/, `(salvo em ${salvo.salvoEm}, antes de a aba ser recarregada)\n`);
    } catch (_) { return null; }
  }

  const textoDoLog = () => estado.log.map((l) => `${l.hora} ${l.nivel.toUpperCase().padEnd(5)} ${l.texto}`).join('\n') || '(vazio)';

  function resumoDiagnostico() {
    const notas = [...estado.notas.values()];
    const conta = (f) => notas.filter(f).length;
    return {
      fase: estado.fase,
      mensagem: estado.mensagem,
      progresso: estado.progresso,
      notas: notas.length,
      emitidas: conta((n) => n.tipo === 'emitidas'),
      recebidas: conta((n) => n.tipo === 'recebidas'),
      detalhadas: conta((n) => n.detalhe),
      porSituacao: notas.reduce((a, n) => { a[n.situacao] = (a[n.situacao] || 0) + 1; return a; }, {}),
      semData: conta((n) => !n.dataEmissao),
      semCompetencia: conta((n) => !n.competencia),
      semValor: conta((n) => n.valor == null),
      usuarioIdentificado: !!estado.usuario.doc,
      arquivos: estado.arquivos,
    };
  }

  function textoDiagnostico() {
    const extra = { Estado: resumoDiagnostico(), Registro: textoDoLog() };
    if (anterior) extra['Execução anterior'] = anterior;
    return diag.texto(extra);
  }

  function novoEstado() {
    return {
      fase: 'ocioso', // ocioso | listando | detalhando | gerando | concluido | interrompido | cancelado
      mensagem: '',
      parametros: null,
      progresso: { atual: 0, total: 0 },
      notas: new Map(), // "tipo:chave" → nota
      usuario: { doc: '', nome: '' },
      arquivos: [],
      log: [],
    };
  }

  const rodando = () => ['listando', 'detalhando', 'gerando'].includes(estado.fase);

  function log(texto, nivel = 'info') {
    estado.log.push({ hora: new Date().toLocaleTimeString('pt-BR'), nivel, texto });
    if (estado.log.length > MAX_LOG) estado.log.splice(0, estado.log.length - MAX_LOG);
  }

  function resumo() {
    const notas = [...estado.notas.values()];
    const conta = (tipo) => notas.filter((n) => n.tipo === tipo).length;
    return {
      fase: estado.fase,
      mensagem: estado.mensagem,
      parametros: estado.parametros,
      progresso: estado.progresso,
      total: notas.length,
      porTipo: { emitidas: conta('emitidas'), recebidas: conta('recebidas') },
      detalhadas: notas.filter((n) => n.detalhe).length,
      arquivos: estado.arquivos,
      log: estado.log.slice(-120),
      usuario: estado.usuario,
    };
  }

  /* ---------- rede ---------- */

  async function pausa() {
    const ms = estado.parametros?.pausaMs ?? 1000;
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      if (pedidoCancelar) throw new Interrupcao('cancelado', 'Coleta cancelada.');
      await comum.dormir(Math.min(200, fim - Date.now()));
    }
  }

  function ehLogin(url) {
    return /\/EmissorNacional\/Login(\/|\?|$)/i.test(url) || /acesso\.gov\.br|sso\.acesso/i.test(url);
  }

  /**
   * Busca uma página do portal com os cookies da sessão e devolve o Document.
   * Cada chamada vira uma linha no diagnóstico (`reg`), que o chamador completa
   * com o que leu da página.
   */
  async function obterPagina(url, tentativa = 1, rotulo = '') {
    if (pedidoCancelar) throw new Interrupcao('cancelado', 'Coleta cancelada.');
    const u = new URL(url);
    const reg = diag.requisicao({ caminho: `${u.pathname.replace(/^\/EmissorNacional/, '')}${decodeURIComponent(u.search)}${rotulo ? ` [${rotulo}]` : ''}${tentativa > 1 ? ` (tentativa ${tentativa})` : ''}` });
    const t0 = performance.now();
    let resp;
    try {
      resp = await fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
    } catch (e) {
      reg.ms = Math.round(performance.now() - t0);
      reg.falha = e.message;
      diag.erro(e, `fetch ${u.pathname}`);
      if (tentativa < 3) { log(`Falha de rede, tentando de novo (${tentativa + 1}/3)…`, 'aviso'); await pausa(); await comum.dormir(2000 * tentativa); return obterPagina(url, tentativa + 1, rotulo); }
      throw new Interrupcao('erro', `Falha de rede ao acessar o portal: ${e.message}`);
    }
    reg.ms = Math.round(performance.now() - t0);
    reg.status = resp.status;
    if (resp.redirected) { try { const d = new URL(resp.url); reg.redirecionadoPara = d.origin === location.origin ? d.pathname : `${d.origin}${d.pathname}`; } catch (_) { /* ignora */ } }
    if (diag.requisicoes.length % 20 === 0) salvarDiagnostico();
    if (ehLogin(resp.url)) { reg.resultado = 'tela de login'; throw new Interrupcao('sessao', 'A sessão do portal expirou. Faça login de novo e gere outra vez (você pode exportar o que já foi coletado).'); }
    if (resp.status === 429 || resp.status >= 500) {
      if (tentativa < 3) { log(`Portal respondeu ${resp.status}; aguardando para tentar de novo…`, 'aviso'); await comum.dormir(5000 * tentativa); return obterPagina(url, tentativa + 1, rotulo); }
      throw new Interrupcao('erro', `O portal respondeu com erro ${resp.status}. Tente mais tarde.`);
    }
    if (resp.status === 401 || resp.status === 403) throw new Interrupcao('sessao', 'O portal recusou o acesso (sessão expirada?). Faça login de novo.');
    if (!resp.ok) throw new Interrupcao('erro', `O portal respondeu com erro ${resp.status} em ${new URL(url).pathname}.`);
    const html = await resp.text();
    reg.tamanho = html.length;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (doc.querySelector('form[action*="/Login"] input[type="password"], #formLogin')) {
      reg.resultado = 'formulário de login';
      diag.assinatura('formulário de login no lugar da página', doc, { url: resp.url, status: resp.status, html });
      throw new Interrupcao('sessao', 'A sessão do portal expirou. Faça login de novo (você pode exportar o que já foi coletado).');
    }
    return { doc, html, url: resp.url, status: resp.status, reg };
  }

  /* ---------- etapa 1: listagem ---------- */

  function urlListagem(tipo, janela, pg) {
    const q = new URLSearchParams({ busca: '', datainicio: janela.inicio, datafim: janela.fim });
    if (pg > 1) q.set('pg', String(pg));
    return `${BASE}/Notas/${TIPOS[tipo]}?${q}`;
  }

  async function listarJanela(tipo, janela) {
    let vistas = 0;
    let novasNaJanela = 0;
    for (let pg = 1; pg <= MAX_PAGINAS; pg += 1) {
      const { doc, html, url, status, reg } = await obterPagina(urlListagem(tipo, janela, pg));
      const r = parserTabela.parsearListagem(doc);
      if (!r.reconhecida) {
        reg.resultado = 'listagem NÃO reconhecida';
        diag.assinatura(`listagem ${tipo} não reconhecida`, doc, { url, status, html });
        throw new Interrupcao('erro', 'O portal devolveu uma página inesperada (a sessão pode ter expirado). Recarregue o portal e tente de novo.');
      }
      diag.observar(`situações na listagem (${tipo})`, ...diagnostico.situacoesDaListagem(doc));
      diag.observar(`formato das linhas (${tipo})`, ...diagnostico.formatoDasLinhas(doc));
      const semDoc = r.linhas.filter((l) => !l.contraparteDoc).length;
      if (semDoc) diag.observar('linhas sem CNPJ/CPF da contraparte', `${tipo}: ${semDoc} de ${r.linhas.length}`);
      diag.observar(`cabeçalho da tabela (${tipo})`, [...doc.querySelectorAll('table thead th')].map((th) => th.textContent.trim()).filter(Boolean).join(' | '));
      if (r.total != null && r.total > r.linhas.length) diag.observar(`marcação da paginação (${tipo})`, diagnostico.marcacaoPaginacao(doc));
      const incompletas = r.linhas.filter((l) => !l.dataEmissao || !l.competencia || l.valor == null);
      if (incompletas.length) diag.observar('linhas da listagem com campo vazio', `${tipo}: ${incompletas.length} de ${r.linhas.length} (data/competência/valor)`);
      if (!estado.usuario.doc && r.usuario.doc) estado.usuario = r.usuario;
      if (r.linhas.length === 0) {
        reg.resultado = `0 linha(s), total ${r.total ?? '?'}${r.mensagem ? `, mensagem: ${r.mensagem}` : ''}`;
        if (r.mensagem && r.total == null) log(`${janela.inicio}–${janela.fim}: ${r.mensagem}`, 'aviso');
        break;
      }
      let novas = 0;
      for (const linha of r.linhas) {
        const k = `${tipo}:${linha.chave}`;
        if (!estado.notas.has(k)) { estado.notas.set(k, { ...linha, tipo }); novas += 1; }
      }
      vistas += r.linhas.length;
      novasNaJanela += novas;
      reg.resultado = `${r.linhas.length} linha(s), total ${r.total ?? '?'}, ${novas} nova(s)`;
      if (r.total != null && vistas >= r.total) break;
      if (novas === 0) {
        // a página veio repetida: o portal não aceitou a paginação
        if (r.total != null && vistas - r.linhas.length < r.total) {
          diag.observar('paginação ignorada pelo portal', `${tipo} ${janela.inicio}–${janela.fim} pg=${pg}`);
          log(`${janela.inicio}–${janela.fim}: a página ${pg} veio repetida (o portal não paginou); podem faltar notas.`, 'aviso');
        }
        break;
      }
      await pausa();
    }
    log(`${TIPOS[tipo]} ${janela.inicio} a ${janela.fim}: ${novasNaJanela} nota(s).`);
  }

  /* ---------- etapa 2: detalhes ---------- */

  async function detalhar(nota, indice) {
    const k = comum.lerChave(nota.chave);
    const rotulo = `nota #${indice + 1}, nº ${k?.numero ?? '?'}, ${nota.tipo}`;
    const { doc, html, url, status, reg } = await obterPagina(`${BASE}/Notas/Visualizar/Index/${nota.chave}`, 1, rotulo);
    const d = parserVisualizar.parsearVisualizar(doc);
    if (!d) {
      reg.resultado = 'Visualizar NÃO reconhecida';
      diag.assinatura(`Visualizar não reconhecida (${rotulo})`, doc, { url, status, html });
      if (/hcaptcha|formModalCaptcha|ModalCaptcha/i.test(html) || /captcha/i.test(url)) {
        throw new Interrupcao('captcha', 'O portal passou a pedir captcha para abrir as notas. A coleta parou; exporte o que já foi coletado ou gere sem "Detalhar".');
      }
      log(`Nota ${comum.lerChave(nota.chave)?.numero ?? nota.chave}: tela de detalhes não reconhecida; fica só com os dados da listagem.`, 'aviso');
      return;
    }
    nota.detalhe = d;
    const faltando = CAMPOS_ESPERADOS.filter((c) => d[c] == null);
    reg.resultado = faltando.length ? `ok; sem ${faltando.join(', ')}` : 'ok';
    diag.observar('campos não encontrados no Visualizar', ...faltando);
    diag.observar('situação (Visualizar)', d.situacaoTexto);
    diag.observar('retenção do ISSQN (Visualizar)', d.issRetencaoTexto);
    diag.observar('tributação do ISSQN (Visualizar)', d.tributacaoIssqn);
    if (d.situacao && d.situacao !== nota.situacao) diag.observar('situação diferente entre listagem e Visualizar', `${nota.situacao} → ${d.situacao} (${rotulo})`);
    if (nota.valor != null && d.valorServico != null && Math.abs(nota.valor - d.valorServico) > 0.005) {
      diag.observar('valor diferente entre listagem e Visualizar', rotulo);
    }
    if (nota.ativa && d.situacao && d.situacao !== 'normal' && d.situacao !== 'substituta') {
      const s = comum.classificarSituacao(d.situacaoTexto);
      Object.assign(nota, { situacao: s.codigo, situacaoRotulo: s.rotulo, ativa: s.ativa });
    }
  }

  /* ---------- etapa 3: Excel ---------- */

  function base64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function gerarArquivos() {
    const p = estado.parametros;
    const notas = [...estado.notas.values()];
    const arquivos = [];
    for (const tipo of p.tipos) {
      const doTipo = notas.filter((n) => n.tipo === tipo);
      if (doTipo.length === 0) { log(`Nenhuma nota ${tipo} no período; arquivo não gerado.`, 'aviso'); continue; }
      const u8 = await gerarExcel.gerarExcel(notas, { tipo, usuario: estado.usuario, periodo: p.periodoTexto });
      const nome = gerarExcel.nomeArquivo({ doc: estado.usuario.doc, tipo, rotuloPeriodo: p.rotulo });
      const url = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64(u8)}`;
      const r = await chrome.runtime.sendMessage({ acao: 'baixar', url, nome });
      if (!r?.ok) throw new Interrupcao('erro', `Não foi possível baixar ${nome}: ${r?.erro || 'erro desconhecido'}`);
      log(`Arquivo ${nome} baixado (${doTipo.length} nota(s)).`);
      arquivos.push(nome);
    }
    return arquivos;
  }

  /* ---------- orquestração ---------- */

  async function executar(parametros) {
    estado = novoEstado();
    pedidoCancelar = false;
    estado.parametros = parametros;
    diag = novoDiagnostico(parametros);
    try {
      const janelas = comum.janelas(parametros.inicio, parametros.fim, 30);
      estado.fase = 'listando';
      estado.progresso = { atual: 0, total: janelas.length * parametros.tipos.length };
      log(`Período ${parametros.periodoTexto}: ${janelas.length} consulta(s) de até 30 dias por tipo.`);
      for (const tipo of parametros.tipos) {
        for (const janela of janelas) {
          await listarJanela(tipo, janela);
          estado.progresso.atual += 1;
          await pausa();
        }
      }
      log(`Listagem concluída: ${estado.notas.size} nota(s) sem repetição.`);

      if (parametros.detalhar && estado.notas.size) {
        estado.fase = 'detalhando';
        const notas = [...estado.notas.values()];
        estado.progresso = { atual: 0, total: notas.length };
        for (const [i, nota] of notas.entries()) {
          await detalhar(nota, i);
          estado.progresso.atual += 1;
          if (estado.progresso.atual < notas.length) await pausa();
        }
        log(`Detalhes lidos de ${notas.filter((n) => n.detalhe).length} nota(s).`);
      }

      estado.fase = 'gerando';
      estado.arquivos = await gerarArquivos();
      estado.fase = 'concluido';
      estado.mensagem = estado.arquivos.length ? 'Pronto! Veja o(s) arquivo(s) nos downloads.' : 'Nenhuma nota encontrada no período.';
    } catch (e) {
      const motivo = e instanceof Interrupcao ? e.motivo : 'erro';
      estado.fase = motivo === 'cancelado' ? 'cancelado' : 'interrompido';
      estado.mensagem = e.message || String(e);
      log(estado.mensagem, motivo === 'cancelado' ? 'aviso' : 'erro');
      diag.erro(e, `fase ${estado.fase === 'interrompido' ? 'interrompida' : estado.fase}`);
      if (!(e instanceof Interrupcao)) console.error('[NFS-e Relatório]', e);
    } finally {
      salvarDiagnostico();
    }
  }

  async function exportarParcial() {
    if (rodando()) return { ok: false, erro: 'Aguarde a coleta terminar ou cancele antes de exportar.' };
    if (!estado.notas.size) return { ok: false, erro: 'Nada coletado ainda.' };
    const faseAntes = estado.fase;
    try {
      estado.fase = 'gerando';
      estado.arquivos = await gerarArquivos();
      estado.fase = faseAntes;
      return { ok: true, arquivos: estado.arquivos };
    } catch (e) {
      estado.fase = faseAntes;
      log(e.message, 'erro');
      diag.erro(e, 'exportar parcial');
      salvarDiagnostico();
      return { ok: false, erro: e.message };
    }
  }

  function ouvinte(msg, _remetente, responder) {
    switch (msg?.acao) {
      case 'ping': responder({ ok: true, versao, rodando: rodando() }); return false;
      case 'versao': versao = msg.versao; responder({ ok: true }); return false;
      case 'desligar':
        if (rodando()) { responder({ ok: false, erro: 'coleta em andamento' }); return false; }
        salvarDiagnostico();
        chrome.runtime.onMessage.removeListener(ouvinte);
        globalThis.__nfseColetor.ativo = false;
        responder({ ok: true });
        return false;
      case 'estado': responder(resumo()); return false;
      case 'iniciar':
        if (rodando()) { responder({ ok: false, erro: 'Já existe uma coleta em andamento nesta aba.' }); return false; }
        executar(msg.parametros).catch((e) => { diag.erro(e, 'executar'); salvarDiagnostico(); });
        responder({ ok: true });
        return false;
      case 'cancelar': pedidoCancelar = true; responder({ ok: true }); return false;
      case 'exportar': exportarParcial().then(responder); return true;
      case 'diagnostico':
        try { responder({ ok: true, texto: textoDiagnostico() }); } catch (e) { responder({ ok: false, erro: `${e.message}\n${e.stack}` }); }
        return false;
      default: return false;
    }
  }

  chrome.runtime.onMessage.addListener(ouvinte);
  globalThis.__nfseColetor = { ativo: true };
})();
