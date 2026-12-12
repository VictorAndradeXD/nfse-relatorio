/* Diagnóstico: registra o que a extensão fez (requisições, erros com pilha,
 * estrutura das páginas que não reconheceu) num relatório de texto que o
 * usuário pode baixar e mandar para quem for investigar.
 *
 * O relatório NÃO leva dados das notas: nomes, valores e endereços nunca
 * entram, e chaves de acesso, CNPJ, CPF e e-mails são mascarados em todo o
 * texto antes de sair (anonimizar). Das páginas guarda só a estrutura:
 * seletores presentes, títulos de seção e rótulos de campo, sem os valores. */
(function (raiz, fabrica) {
  const mod = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (raiz.NFSe = raiz.NFSe || {}).diagnostico = mod;
})(globalThis, function () {
  'use strict';

  const MAX_REQUISICOES = 3000;
  const MAX_ERROS = 50;
  const MAX_ASSINATURAS = 10;

  /** Mascara chave de acesso, CNPJ, CPF e e-mail em qualquer texto. */
  function anonimizar(texto) {
    return String(texto ?? '')
      .replace(/(?<!\d)\d{50}(?!\d)/g, '<chave>')
      .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, '<cnpj>')
      .replace(/\d{3}\.\d{3}\.\d{3}-\d{2}/g, '<cpf>')
      .replace(/(?<!\d)\d{14}(?!\d)/g, '<cnpj>')
      .replace(/(?<!\d)\d{11}(?!\d)/g, '<cpf>')
      .replace(/(?<!\d)\d{2}\.\d{3}\.\d{3}(?![\d/])/g, '<raiz-cnpj>')
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
  }

  const textoDe = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const cortar = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
  const SELETORES = ['#formFiltros', 'table tbody tr', 'div.paginacao', '.paginacao .descricao', '.pagination', '.sem-registros',
    '.field-validation-error', '.perfil .inscricao', '.panel-title', '.form-group', '#modalCaptcha', '#hcaptcha-container',
    'form[action*="Login"]', 'input[type="password"]'];

  /** Estrutura de uma página, sem dados: para entender por que não foi reconhecida. */
  function assinaturaPagina(doc, { url = '', status = null, html = '' } = {}) {
    const contagem = {};
    for (const s of SELETORES) {
      const n = doc.querySelectorAll(s).length;
      if (n) contagem[s] = n;
    }
    const caminho = (() => { try { const u = new URL(url); return u.pathname; } catch (_) { return url; } })();
    return {
      caminho,
      status,
      tamanho: html.length,
      titulo: cortar(textoDe(doc.querySelector('title'))),
      seletores: contagem,
      formularios: [...doc.querySelectorAll('form')].slice(0, 5).map((f) => `${f.id || '(sem id)'} → ${(f.getAttribute('action') || '').replace(/^https?:\/\/[^/]+/, '')}`),
      // textos de cabeçalhos e mensagens do portal (não são dados de nota)
      mensagens: [...doc.querySelectorAll('h1, h2, h3:not(.panel-title), h4.modal-title, .alert, .field-validation-error, .sem-registros, .bd-callout')]
        .map(textoDe).filter(Boolean).slice(0, 12).map((t) => cortar(t, 200)),
      secoes: [...doc.querySelectorAll('.panel-title')].map(textoDe).slice(0, 20),
      rotulos: [...doc.querySelectorAll('.form-group label')].map(textoDe).filter(Boolean).slice(0, 80),
      cabecalhoTabela: [...doc.querySelectorAll('table thead th')].map(textoDe).filter(Boolean),
      classesDaLinha: (() => {
        const tr = doc.querySelector('table tbody tr');
        if (!tr) return null;
        return { atributos: [...tr.attributes].map((a) => a.name), colunas: [...tr.children].map((td) => td.className || td.tagName.toLowerCase()) };
      })(),
    };
  }

  /** Como o portal marca a situação de cada linha (valores distintos). */
  function situacoesDaListagem(doc) {
    const vistas = new Set();
    for (const tr of doc.querySelectorAll('table tbody tr')) {
      const img = tr.querySelector('td.td-situacao img');
      const src = (img?.getAttribute('src') || '').split('/').pop();
      const titulo = img?.getAttribute('data-original-title') || img?.getAttribute('title') || img?.getAttribute('alt') || '';
      vistas.add(`data-situacao="${tr.getAttribute('data-situacao') ?? ''}" | ícone="${src}" | dica="${titulo}"`);
    }
    return [...vistas];
  }

  /**
   * Formato do texto de cada coluna das primeiras linhas, sem o conteúdo:
   * letras viram "A" (palavras seguidas, "A…") e dígitos viram "9".
   * Ex.: "99999999999999 - A…" mostra que o CNPJ veio sem formatação.
   */
  function formatoDasLinhas(doc, max = 2) {
    return [...doc.querySelectorAll('table tbody tr')].slice(0, max).map((tr) => [...tr.children]
      .filter((td) => !td.classList.contains('td-opcoes'))
      .map((td) => `${td.className || 'td'}="${textoDe(td).replace(/[A-Za-zÀ-ÿ]+/g, 'A').replace(/A([ .,/&'-]+A)+/g, 'A…').replace(/\d/g, '9').slice(0, 40)}"`)
      .join(' '));
  }

  /** Marcação do bloco de paginação (sem estilos), para conferir como o portal pagina. */
  function marcacaoPaginacao(doc) {
    const p = doc.querySelector('div.paginacao');
    if (!p) return null;
    const copia = p.cloneNode(true);
    copia.querySelectorAll('*').forEach((el) => { el.removeAttribute('style'); });
    return cortar(copia.outerHTML.replace(/\s+/g, ' '), 3000);
  }

  function erroParaObjeto(e) {
    if (!e) return { mensagem: String(e) };
    return { tipo: e.name || typeof e, motivo: e.motivo, mensagem: e.message || String(e), pilha: e.stack ? String(e.stack).split('\n').slice(0, 12).join('\n') : undefined };
  }

  class Diagnostico {
    constructor(meta = {}) {
      this.inicio = Date.now();
      this.meta = { ...meta, iniciadoEm: new Date().toISOString() };
      this.requisicoes = [];
      this.descartadas = 0;
      this.erros = [];
      this.assinaturas = [];
      this.observacoes = {}; // nome → Set de valores distintos
    }

    /** Registra uma requisição; devolve o objeto para o chamador completar (resultado). */
    requisicao(dados) {
      const r = { t: Date.now() - this.inicio, ...dados };
      this.requisicoes.push(r);
      if (this.requisicoes.length > MAX_REQUISICOES) { this.requisicoes.shift(); this.descartadas += 1; }
      return r;
    }

    erro(e, contexto = '') {
      if (this.erros.length >= MAX_ERROS) return;
      this.erros.push({ t: Date.now() - this.inicio, contexto, ...erroParaObjeto(e) });
    }

    assinatura(motivo, doc, info) {
      if (this.assinaturas.length >= MAX_ASSINATURAS) return;
      this.assinaturas.push({ motivo, ...assinaturaPagina(doc, info) });
    }

    /** Guarda valores distintos de algo observado (ex.: situações, marcação da paginação). */
    observar(nome, ...valores) {
      for (const v of valores) {
        if (v == null || v === '') continue;
        if (!this.observacoes[nome]) this.observacoes[nome] = new Set();
        if (this.observacoes[nome].size < 40) this.observacoes[nome].add(String(v));
      }
    }

    paraJSON() {
      return {
        inicio: this.inicio,
        meta: this.meta,
        requisicoes: this.requisicoes,
        descartadas: this.descartadas,
        erros: this.erros,
        assinaturas: this.assinaturas,
        observacoes: Object.fromEntries(Object.entries(this.observacoes).map(([k, v]) => [k, [...v]])),
      };
    }

    static deJSON(o) {
      const d = new Diagnostico();
      Object.assign(d, o, { observacoes: Object.fromEntries(Object.entries(o.observacoes || {}).map(([k, v]) => [k, new Set(v)])) });
      return d;
    }

    /** Relatório legível. `extra` = seções adicionais { titulo: texto|objeto }. */
    texto(extra = {}) {
      const s = (ms) => `+${(ms / 1000).toFixed(1)}s`;
      const kb = (n) => (n == null ? '' : `${Math.round(n / 1024)} KB`);
      const linhas = [];
      const secao = (t) => { linhas.push('', `== ${t} ${'='.repeat(Math.max(3, 60 - t.length))}`); };

      linhas.push('NFS-e Relatório: diagnóstico', 'Sem dados das notas; chaves, CNPJ, CPF e e-mails mascarados.');
      secao('Ambiente e parâmetros');
      for (const [k, v] of Object.entries(this.meta)) linhas.push(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
      for (const [titulo, conteudo] of Object.entries(extra)) {
        secao(titulo);
        linhas.push(typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo, null, 2));
      }
      secao(`Erros (${this.erros.length})`);
      if (!this.erros.length) linhas.push('(nenhum)');
      for (const e of this.erros) {
        linhas.push(`${s(e.t)} [${e.contexto || '-'}] ${e.tipo || ''}${e.motivo ? `/${e.motivo}` : ''}: ${e.mensagem}`);
        if (e.pilha) linhas.push(e.pilha.split('\n').map((l) => `    ${l.trim()}`).join('\n'));
      }
      secao('Observações do portal');
      const obs = Object.entries(this.observacoes);
      if (!obs.length) linhas.push('(nenhuma)');
      for (const [k, v] of obs) { linhas.push(`${k}:`); for (const x of v) linhas.push(`  - ${x}`); }
      secao(`Páginas não reconhecidas (${this.assinaturas.length})`);
      if (!this.assinaturas.length) linhas.push('(nenhuma)');
      for (const a of this.assinaturas) linhas.push(JSON.stringify(a, null, 2));
      secao(`Requisições (${this.requisicoes.length}${this.descartadas ? `, ${this.descartadas} mais antigas descartadas` : ''})`);
      for (const r of this.requisicoes) {
        const destino = r.redirecionadoPara ? ` ⇒ ${r.redirecionadoPara}` : '';
        const status = r.status ?? (r.falha ? `FALHA (${r.falha})` : '?');
        linhas.push(`${s(r.t)} ${r.caminho} → ${status}${destino} (${r.ms ?? '?'} ms${r.tamanho != null ? `, ${kb(r.tamanho)}` : ''})${r.resultado ? `  ${r.resultado}` : ''}`);
      }
      return anonimizar(linhas.join('\n')) + '\n';
    }
  }

  return { Diagnostico, anonimizar, assinaturaPagina, situacoesDaListagem, formatoDasLinhas, marcacaoPaginacao, erroParaObjeto };
});
