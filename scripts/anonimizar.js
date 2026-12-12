#!/usr/bin/env node
/* Gera test/fixtures/*.html a partir das páginas reais salvas em amostras/
 * (pasta fora do git), trocando todo dado pessoal por dado fictício:
 *   - CNPJ, CPF, e-mail e telefone (por padrão de texto);
 *   - nomes e endereços (por posição na página: perfil, coluna da tabela,
 *     rótulos "Razão Social", "Nome", "Endereço" etc. da tela Visualizar);
 *   - chaves de acesso (o CNPJ, o município e o número embutidos também são trocados);
 *   - valores, município, números das notas e da DPS e descrição do serviço;
 *   - tokens (CSRF, data-chave).
 * Remove scripts, estilos e imagens externas. No fim confere que nenhum dos
 * valores originais sobrou nos arquivos gerados; se sobrou, falha.
 * Uso: npm run fixtures */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const ORIGEM = path.join(ROOT, 'amostras');
const DESTINO = path.join(ROOT, 'test', 'fixtures');

const RE_CNPJ = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g;
const RE_CPF = /\d{3}\.\d{3}\.\d{3}-\d{2}/g;
const RE_EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const RE_FONE = /\(\d{2}\)\s?\d{4,5}-\d{4}/g;
const RE_CHAVE = /\b\d{50}\b/g;

const digitos = (s) => s.replace(/\D/g, '');
const fmtCnpj = (d) => `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
const fmtCpf = (d) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;

/* Mapas determinísticos: o mesmo valor real vira sempre o mesmo fictício. */
const mapaCnpj = new Map();
const mapaCpf = new Map();
const mapaNome = new Map();
const NOMES = ['EMPRESA EXEMPLO LTDA', 'CLIENTE FICTICIO S.A.', 'ACADEMIA MODELO LTDA', 'PLANO DE SAUDE TESTE LTDA',
  'COMERCIO DEMONSTRACAO ME', 'SERVICOS SIMULADOS EIRELI'];

function cnpjFicticio(real) {
  const d = digitos(real);
  if (!mapaCnpj.has(d)) {
    const n = mapaCnpj.size + 1;
    guardar(`${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}`); // raiz do CNPJ (nome do MEI começa com ela)
    mapaCnpj.set(d, `${String(11111111 * n).slice(0, 8).padStart(8, '0')}0001${String(10 + n).slice(-2)}`);
  }
  return mapaCnpj.get(d);
}
function cpfFicticio(real) {
  const d = digitos(real);
  if (!mapaCpf.has(d)) mapaCpf.set(d, `${String(111111111 * (mapaCpf.size + 1)).slice(0, 9)}${String(20 + mapaCpf.size).slice(-2)}`);
  return mapaCpf.get(d);
}
function nomeFicticio(real) {
  const chave = real.trim().toUpperCase();
  if (!mapaNome.has(chave)) mapaNome.set(chave, NOMES[mapaNome.size % NOMES.length] + (mapaNome.size >= NOMES.length ? ` ${mapaNome.size}` : ''));
  return mapaNome.get(chave);
}
const MUNICIPIO_FICTICIO = 'Exemplópolis/SP';
const COD_MUNICIPIO_FICTICIO = '3599999';

/* Números das notas: 101, 102… na ordem em que aparecem. */
const mapaNumero = new Map();
function numeroFicticio(real) {
  const n = Number(digitos(String(real)));
  if (!mapaNumero.has(n)) mapaNumero.set(n, 101 + mapaNumero.size);
  return mapaNumero.get(n);
}
const mapaDps = new Map();
function dpsFicticia(real) {
  if (!mapaDps.has(real)) mapaDps.set(real, String(41 + mapaDps.size));
  return mapaDps.get(real);
}

/* Valores em reais: o mesmo valor real vira sempre o mesmo fictício (listagem e Visualizar batem). */
const VALORES = [1500, 4250, 315.4, 870.9, 2200, 199.99, 3333.33, 640];
const mapaValor = new Map();
const centavos = (br) => Math.round(Number(br.replace(/\./g, '').replace(',', '.')) * 100);
const fmtBR = (n, milhar = true) => {
  const [int, dec] = n.toFixed(2).split('.');
  return `${milhar ? int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : int},${dec}`;
};
function valorFicticio(br, milhar = true) {
  const c = centavos(br);
  if (c === 0) return br; // zeros ficam como estão
  guardar(fmtBR(c / 100));
  if (!mapaValor.has(c)) mapaValor.set(c, VALORES[mapaValor.size % VALORES.length] + Math.floor(mapaValor.size / VALORES.length));
  return fmtBR(mapaValor.get(c), milhar);
}

/* Chave: cMun(7) tpAmb(1) tpInsc(1) inscFed(14) nNFSe(13) AAMM(4) cNum(9) DV(1). */
function chaveFicticia(chave) {
  const insc = chave.slice(9, 23);
  const novaInsc = chave[8] === '1' ? `000${cpfFicticio(insc.slice(3))}` : cnpjFicticio(insc);
  const numero = String(numeroFicticio(chave.slice(23, 36))).padStart(13, '0');
  return COD_MUNICIPIO_FICTICIO + chave.slice(7, 9) + novaInsc + numero + chave.slice(36, 40) + '123456789' + chave.slice(49);
}

const sensiveis = new Set(); // valores reais vistos, para a conferência final
const FICTICIOS = /exemplo\.com\.br|^\(00\)0000-0000$|FICTICI|Exemplópolis/;
const RE_MUNICIPIO = /[A-Za-zÀ-ú' ]{3,}\/(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/g;
function guardar(v) {
  const t = (v || '').trim();
  if (t.length >= 4 && t !== '-' && !FICTICIOS.test(t)) sensiveis.add(t);
}

function trocarTextoLivre(s) {
  return s
    .replace(RE_CHAVE, (c) => { guardar(c); return chaveFicticia(c); })
    .replace(RE_CNPJ, (c) => { guardar(c); return fmtCnpj(cnpjFicticio(c)); })
    .replace(RE_CPF, (c) => { guardar(c); return fmtCpf(cpfFicticio(c)); })
    .replace(RE_EMAIL, (e) => { guardar(e); return 'contato@exemplo.com.br'; })
    .replace(RE_FONE, (f) => { guardar(f); return '(00)0000-0000'; })
    .replace(RE_MUNICIPIO, (m) => { if (FICTICIOS.test(m)) return m; guardar(m.trim()); return MUNICIPIO_FICTICIO; });
}

/** Título da seção (painel) de um campo da tela Visualizar. */
function secaoDe(el) {
  for (let p = el.closest('.panel'); p; p = p.parentElement && p.parentElement.closest('.panel')) {
    const t = [...p.children].find((c) => c.classList.contains('panel-title'));
    if (t) return t.textContent.trim();
  }
  return '';
}

function anonimizar(html) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;

  doc.querySelectorAll('script, link, style, noscript, iframe').forEach((e) => e.remove());
  doc.querySelectorAll('img').forEach((img) => {
    img.setAttribute('src', path.basename(img.getAttribute('src') || ''));
  });
  doc.querySelectorAll('input[name="__RequestVerificationToken"]').forEach((e) => e.setAttribute('value', 'TOKEN-FICTICIO'));
  doc.querySelectorAll('[data-chave]').forEach((e) => { guardar(e.getAttribute('data-chave')); e.setAttribute('data-chave', 'CHAVE-CIFRADA-FICTICIA'); });
  doc.querySelectorAll('a[href*="Impressao?chave="]').forEach((a) => {
    a.setAttribute('href', a.getAttribute('href').replace(/chave=[^&"]+/, 'chave=CHAVE-CIFRADA-FICTICIA'));
  });

  // Perfil no cabeçalho: "<raiz do CNPJ> <NOME>".
  doc.querySelectorAll('.perfil .nome').forEach((e) => {
    const t = e.textContent.trim();
    guardar(t);
    guardar(t.replace(/^[\d.]+\s*/, ''));
    e.textContent = '11.111.111 EMPRESA DO USUARIO FICTICIA';
  });

  // Coluna "Emitida para"/"Emitida por": <span class="cnpj">…</span> - NOME
  doc.querySelectorAll('td.td-texto-grande > div').forEach((div) => {
    for (const no of [...div.childNodes]) {
      if (no.nodeType === 3 && /[A-Za-z]{3}/.test(no.textContent)) {
        const nome = no.textContent.replace(/^[\s-]+/, '').trim();
        guardar(nome);
        no.textContent = no.textContent.replace(nome, nomeFicticio(nome));
      }
    }
  });

  // Valores da listagem: atributo data-valor ("1000,00") e coluna td-valor ("1.000,00").
  doc.querySelectorAll('tr[data-valor]').forEach((tr) => tr.setAttribute('data-valor', valorFicticio(tr.getAttribute('data-valor'), false)));
  doc.querySelectorAll('td.td-valor').forEach((td) => {
    td.textContent = td.textContent.replace(/\d{1,3}(\.\d{3})*,\d{2}/, (v) => valorFicticio(v));
  });

  // Tela Visualizar: valores, números, série, serviço.
  doc.querySelectorAll('.form-group').forEach((g) => {
    const rotulo = g.querySelector('label')?.textContent.trim() || '';
    const valor = g.querySelector('.form-control-static');
    if (!valor) return;
    const t = valor.textContent.trim();
    const secao = secaoDe(g);
    if (valor.classList.contains('numero') && !/al[ií]quota/i.test(rotulo) && /^\d{1,3}(\.\d{3})*,\d{2}$/.test(t)) {
      valor.textContent = valorFicticio(t);
    } else if (/^N[uú]mero( da NFS-e)?$/i.test(rotulo) && /^\d+$/.test(t)) {
      valor.textContent = /DPS/i.test(secao) ? dpsFicticia(t) : String(numeroFicticio(t));
    } else if (/^S[eé]rie$/i.test(rotulo) && t !== '-') {
      guardar(t);
      valor.textContent = '900';
    } else if (/^Descri[cç][aã]o do servi[cç]o$/i.test(rotulo) && t !== '-') {
      guardar(t);
      valor.textContent = 'Serviço fictício para testes.';
    } else if (/C[oó]digo de Tributa[cç][aã]o Nacional/i.test(rotulo) && t !== '-') {
      guardar(t.replace(/^[\d.]+\s*-\s*/, ''));
      valor.textContent = '990101 - Serviço fictício da tabela nacional, para testes.';
    } else if (/Item da NBS/i.test(rotulo) && t !== '-') {
      guardar(t.replace(/^[\d.]+\s*-\s*/, ''));
      valor.textContent = '199999999 - Serviço fictício da NBS, para testes.';
    } else if (/Informa[cç][oõ]es complementares$/i.test(rotulo) && t !== '-') {
      guardar(t);
      valor.textContent = '-';
    }
  });

  // Tela Visualizar: rótulos com nome/endereço/contato.
  const ROTULOS_PESSOAIS = /raz[aã]o social|^nome|endere[cç]o|telefone|e-?mail|inscri[cç][aã]o municipal/i;
  doc.querySelectorAll('.form-group').forEach((g) => {
    const rotulo = g.querySelector('label')?.textContent.trim() || '';
    const valor = g.querySelector('.form-control-static');
    if (!valor || !ROTULOS_PESSOAIS.test(rotulo)) return;
    const t = valor.textContent.trim();
    if (t === '-' || !t) return;
    guardar(t);
    // partes do endereço também (rua, bairro, CEP) por segurança
    t.split(',').forEach((p) => guardar(p.replace(/^\s*(Bairro|CEP)\s*/i, '')));
    if (/endere/i.test(rotulo)) valor.textContent = 'RUA FICTICIA , 100 , Bairro CENTRO , CEP 00000000';
    else if (/telefone/i.test(rotulo)) valor.textContent = '(00)0000-0000';
    else if (/mail/i.test(rotulo)) valor.textContent = 'contato@exemplo.com.br';
    else if (/inscri/i.test(rotulo)) valor.textContent = '-';
    else valor.textContent = /^\d/.test(t) ? `11.111.111 ${nomeFicticio(t.replace(/^[\d.]+\s*/, ''))}` : nomeFicticio(t);
  });

  // Atributos com href/valores que carregam chave ou documento.
  doc.querySelectorAll('[href]').forEach((a) => a.setAttribute('href', trocarTextoLivre(a.getAttribute('href'))));
  // Texto livre restante (CNPJ/CPF/e-mail/telefone/chave em qualquer lugar).
  const walker = doc.createTreeWalker(doc.body, dom.window.NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) n.textContent = trocarTextoLivre(n.textContent);

  return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
}

function main() {
  if (!fs.existsSync(ORIGEM)) {
    console.error('Pasta amostras/ não encontrada: salve as páginas do portal nela (veja o README).');
    process.exit(1);
  }
  fs.mkdirSync(DESTINO, { recursive: true });
  const gerados = [];
  for (const nome of fs.readdirSync(ORIGEM).filter((f) => f.endsWith('.html'))) {
    const saida = anonimizar(fs.readFileSync(path.join(ORIGEM, nome), 'utf8'));
    fs.writeFileSync(path.join(DESTINO, nome), saida);
    gerados.push(nome);
  }
  // Conferência: nenhum valor real pode aparecer nas fixtures, nem só com dígitos.
  const vazou = [];
  for (const nome of gerados) {
    const s = fs.readFileSync(path.join(DESTINO, nome), 'utf8');
    const so = digitos(s);
    for (const v of sensiveis) {
      const dv = digitos(v);
      if (s.includes(v) || (dv.length >= 11 && so.includes(dv) && !/^0+$/.test(dv))) vazou.push(`${nome}: ${v.slice(0, 6)}…`);
    }
  }
  if (vazou.length) {
    console.error('Dado real sobrou nas fixtures:\n  ' + vazou.join('\n  '));
    process.exit(1);
  }
  console.log(`✔ ${gerados.length} fixtures anonimizadas em test/fixtures (${sensiveis.size} valores conferidos)`);
}

main();
