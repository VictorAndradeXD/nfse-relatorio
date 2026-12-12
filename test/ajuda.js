/* Utilidades dos testes: abre as fixtures (páginas reais anonimizadas) com o
 * DOMParser do jsdom, igual ao que o coletor faz no navegador. */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const FIXTURES = path.join(__dirname, 'fixtures');
const { DOMParser } = new JSDOM('').window;

/** Chave de acesso fictícia e válida no formato: cMun(7) amb(1) tpInsc(1) CNPJ(14) nNFSe(13) AAMM(4) cód(9) DV(1). */
function chave(numero, aamm = '2612', cnpj = '11111111000111', mun = '3599999') {
  const k = `${mun}12${cnpj}${String(numero).padStart(13, '0')}${aamm}123456789${numero % 10}`;
  if (k.length !== 50) throw new Error(`chave de teste com ${k.length} dígitos`);
  return k;
}

const html = (nome) => fs.readFileSync(path.join(FIXTURES, nome), 'utf8');
const doc = (texto) => new DOMParser().parseFromString(texto, 'text/html');
const fixture = (nome) => doc(html(nome));

/**
 * Variação da listagem de Emitidas com `n` linhas (clonando a primeira),
 * total declarado e, opcionalmente, situações por índice.
 */
function listagemSintetica({ n, total, situacoes = {}, base = 'emitidas.html', semRegistros = false }) {
  const d = fixture(base);
  const tbody = d.querySelector('table tbody');
  const modelo = tbody.querySelector('tr');
  tbody.replaceChildren();
  for (let i = 0; i < n; i += 1) {
    const tr = modelo.cloneNode(true);
    const k = chave(1000 + i);
    tr.querySelectorAll('a[href]').forEach((a) => a.setAttribute('href', a.getAttribute('href').replace(/\d{50}/, k)));
    const s = situacoes[i];
    if (s) {
      if (tr.hasAttribute('data-situacao')) tr.setAttribute('data-situacao', s.attr || tr.getAttribute('data-situacao'));
      const img = tr.querySelector('td.td-situacao img');
      if (img && s.titulo) img.setAttribute('data-original-title', s.titulo);
      if (img && s.src) img.setAttribute('src', s.src);
    }
    tbody.append(tr);
  }
  const desc = d.querySelector('div.paginacao .descricao');
  if (semRegistros) {
    d.querySelector('table')?.remove();
    d.querySelector('div.paginacao')?.remove();
    const span = d.createElement('span');
    span.className = 'sem-registros';
    span.textContent = 'Nenhum registro encontrado.';
    d.body.append(span);
  } else if (desc) desc.textContent = `Total de ${total} registros`;
  return d;
}

module.exports = { html, doc, fixture, listagemSintetica, chave };
