#!/usr/bin/env node
/* Teste ponta a ponta num Chrome/Chromium de verdade.
 *
 *  - Sobe um "portal" falso em HTTPS (certificado autoassinado) que responde
 *    como www.nfse.gov.br: o Chrome é apontado para ele com --host-resolver-rules
 *    e todo o resto da internet fica bloqueado (MAP * ~NOTFOUND).
 *  - As páginas são montadas a partir das fixtures (páginas reais anonimizadas):
 *    listagem com 15 notas por página, filtro de no máximo 30 dias, cookie de
 *    sessão obrigatório, tela Visualizar e redirecionamento para /Login.
 *  - Carrega a extensão (CDP Extensions.loadUnpacked), usa o popup como o
 *    usuário usaria e confere os .xlsx baixados (numa pasta temporária).
 *  - Cenário 2: a sessão expira no meio; a coleta para e "Exportar o que já
 *    foi coletado" gera o arquivo parcial.
 * Uso: npm run test:e2e   (CHROME_PATH=/caminho/do/chrome para escolher o binário) */
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const ExcelJS = require('exceljs');
const { chave } = require('./ajuda.js');

const ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fx = (n) => fs.readFileSync(path.join(FIXTURES, n), 'utf8');
const brl = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isoBR = (iso) => iso.split('-').reverse().join('/');
const brISO = (br) => br.split('/').reverse().join('-');

/* ---------- dados do portal falso ---------- */

const EMITIDAS = [];
for (let i = 0; i < 20; i += 1) EMITIDAS.push({ data: `2026-01-${String(i + 1).padStart(2, '0')}`, valor: 100 * (i + 1) });
EMITIDAS.push({ data: '2026-02-10', valor: 999, cancelada: true });
EMITIDAS.push({ data: '2026-03-05', valor: 1234.56 });
EMITIDAS.push({ data: '2026-03-20', valor: 50 });
EMITIDAS.push({ data: '2026-04-15', valor: 7777 }); // fora do período pedido
EMITIDAS.forEach((n, i) => { n.chave = chave(i + 1, n.data.slice(2, 4) + n.data.slice(5, 7)); });
const RECEBIDAS = [
  { data: '2026-02-03', valor: 268.27 },
  { data: '2026-03-15', valor: 80 },
].map((n, i) => ({ ...n, chave: chave(500 + i, n.data.slice(2, 4) + n.data.slice(5, 7), '44444444000114') }));

const estado = { sessao: null, expirarApos: Infinity, requisicoes: [], violacoes: [] };

function listagem(tipo, q) {
  const base = tipo === 'Emitidas' ? 'emitidas.html' : 'recebidas.html';
  const dom = new JSDOM(fx(base));
  const doc = dom.window.document;
  // sem filtro, o portal abre com um período padrão (últimos 30 dias)
  const ini = brISO(q.get('datainicio') || '11/11/2026');
  const fim = brISO(q.get('datafim') || '11/12/2026');
  const dias = (Date.parse(fim) - Date.parse(ini)) / 86400000;
  const tbody = doc.querySelector('table tbody');
  const modelo = tbody.querySelector('tr');
  tbody.replaceChildren();
  if (!(dias >= 0 && dias <= 30)) {
    estado.violacoes.push(`${tipo} ${q.get('datainicio')}–${q.get('datafim')}`);
    const span = doc.createElement('span');
    span.className = 'field-validation-error';
    span.textContent = 'A pesquisa por data de emissão da NFS-e é restrita a um período máximo de 30 dias.';
    doc.body.append(span);
    doc.querySelector('div.paginacao .descricao').textContent = 'Total de 0 registros';
    return dom.serialize();
  }
  const todas = (tipo === 'Emitidas' ? EMITIDAS : RECEBIDAS).filter((n) => n.data >= ini && n.data <= fim);
  const pg = Number(q.get('pg') || 1);
  for (const n of todas.slice((pg - 1) * 15, pg * 15)) {
    const tr = modelo.cloneNode(true);
    tr.querySelectorAll('a[href]').forEach((a) => a.setAttribute('href', a.getAttribute('href').replace(/\d{50}/, n.chave)));
    const tdData = tr.querySelector('td.td-data, td.td-datahora');
    tdData.textContent = tdData.classList.contains('td-datahora') ? `${isoBR(n.data).slice(0, 6)}${n.data.slice(2, 4)} 10:00` : isoBR(n.data);
    tr.querySelector('td.td-competencia').textContent = `${n.data.slice(5, 7)}/${n.data.slice(0, 4)}`;
    tr.querySelector('td.td-valor').textContent = brl(n.valor);
    // o servidor real manda o CNPJ só com dígitos (quem formata é o JS do portal)
    tr.querySelectorAll('span.cnpj, span.cpf').forEach((sp) => { sp.textContent = sp.textContent.replace(/\D/g, ''); });
    if (tr.hasAttribute('data-valor')) tr.setAttribute('data-valor', brl(n.valor).replace(/\./g, ''));
    if (n.cancelada) {
      tr.setAttribute('data-situacao', 'P102_NFSE_CANCELADA');
      const img = tr.querySelector('td.td-situacao img');
      img.setAttribute('data-original-title', 'NFS-e cancelada');
      img.setAttribute('src', 'tb-cancelada.svg');
    }
    tbody.append(tr);
  }
  doc.querySelector('div.paginacao .descricao').textContent = `Total de ${todas.length} registros`;
  return dom.serialize();
}

function visualizar(ch) {
  const n = [...EMITIDAS, ...RECEBIDAS].find((x) => x.chave === ch);
  if (!n) return null;
  const original = fx('visualizar.html').match(/\d{50}/)[0];
  const valorDaFixture = '1.500,00'; // "Valor do Serviço" e "Valor Líquido" da fixture
  return fx('visualizar.html').split(original).join(ch).split(valorDaFixture).join(brl(n.valor));
}

function responder(req, res) {
  const url = new URL(req.url, 'https://www.nfse.gov.br');
  const cookie = /sessao=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
  const html = (status, corpo, extra = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...extra }); res.end(corpo); };
  const paraLogin = () => html(302, '', { location: '/EmissorNacional/Login?ReturnUrl=' + encodeURIComponent(url.pathname) });

  if (url.pathname === '/EmissorNacional/Login') {
    if (url.searchParams.get('entrar')) {
      estado.sessao = `s${Date.now()}`;
      return html(302, '', { location: '/EmissorNacional/Notas/Emitidas', 'set-cookie': `sessao=${estado.sessao}; Path=/; Secure; HttpOnly; SameSite=Lax` });
    }
    return html(200, '<!DOCTYPE html><html><body><form id="formLogin" action="/EmissorNacional/Login" method="post"><input type="password" name="senha"></form></body></html>');
  }
  if (!url.pathname.startsWith('/EmissorNacional/')) return html(404, 'não encontrado');

  estado.requisicoes.push({ caminho: url.pathname, query: url.search, comCookie: !!cookie });
  if (!cookie || cookie !== estado.sessao) return paraLogin();
  if (estado.expirarApos <= 0) { estado.sessao = null; return paraLogin(); }
  estado.expirarApos -= 1;

  if (/\/Download\//.test(url.pathname)) return html(200, '<div id="modalCaptcha">captcha</div>');
  const m = url.pathname.match(/^\/EmissorNacional\/Notas\/(Emitidas|Recebidas)$/);
  if (m) return html(200, listagem(m[1], url.searchParams));
  const v = url.pathname.match(/^\/EmissorNacional\/Notas\/Visualizar\/Index\/(\d{50})$/);
  if (v) { const corpo = visualizar(v[1]); return corpo ? html(200, corpo) : html(404, 'não encontrada'); }
  return html(404, 'não encontrado');
}

/* ---------- Chrome pelo DevTools Protocol ---------- */

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const bin of ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome']) {
    try { return execFileSync('which', [bin], { encoding: 'utf8' }).trim(); } catch (_) { /* próximo */ }
  }
  throw new Error('Chrome/Chromium não encontrado: defina CHROME_PATH.');
}

/** Comandos de navegador pelo --remote-debugging-pipe (fd 3 escreve, fd 4 lê). */
function pipe(chrome) {
  let buf = '';
  let seq = 0;
  const pendentes = new Map();
  chrome.stdio[4].on('data', (chunk) => {
    buf += chunk;
    const partes = buf.split('\0');
    buf = partes.pop();
    for (const p of partes) {
      const msg = JSON.parse(p);
      const cb = pendentes.get(msg.id);
      if (cb) { pendentes.delete(msg.id); cb(msg); }
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    seq += 1;
    pendentes.set(seq, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
    chrome.stdio[3].write(JSON.stringify({ id: seq, method, params }) + '\0');
  });
}

function conectar(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pendentes = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (pendentes.has(msg.id)) { pendentes.get(msg.id)(msg); pendentes.delete(msg.id); }
  };
  const aberto = new Promise((r) => { ws.onopen = r; });
  const send = (method, params = {}) => new Promise((r) => { seq += 1; pendentes.set(seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });
  return {
    aberto,
    fechar: () => ws.close(),
    async eval(expression) {
      const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (!result) throw new Error('alvo indisponível');
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    /** Screenshot do conteúdo da página (para FOTOS=pasta). */
    async foto(arquivo) {
      const t = await this.eval(`({ w: Math.ceil(document.body.getBoundingClientRect().right), h: document.documentElement.scrollHeight })`);
      const { result } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: t.w, height: t.h, scale: 2 } });
      fs.writeFileSync(arquivo, Buffer.from(result.data, 'base64'));
    },
  };
}
const FOTOS = process.env.FOTOS;
const foto = (alvo, nome) => (FOTOS ? alvo.foto(path.join(FOTOS, nome)) : null);

async function esperar(cond, { tempo = 30000, passo = 250, msg = 'condição' } = {}) {
  const fim = Date.now() + tempo;
  let ultimo;
  while (Date.now() < fim) {
    try { ultimo = await cond(); if (ultimo) return ultimo; } catch (e) { ultimo = e.message; }
    await sleep(passo);
  }
  throw new Error(`tempo esgotado esperando ${msg} (último valor: ${JSON.stringify(ultimo)})`);
}

async function lerXlsx(arquivo) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(arquivo);
  const aba = (nome) => { const out = []; wb.getWorksheet(nome).eachRow((r) => out.push(r.values.slice(1))); return out; };
  return { wb, aba };
}

/* ---------- teste ---------- */

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nfse-relatorio-e2e-'));
  const [key, crt] = [path.join(tmp, 'key.pem'), path.join(tmp, 'crt.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1',
    '-subj', '/CN=www.nfse.gov.br', '-addext', 'subjectAltName=DNS:www.nfse.gov.br'], { stdio: 'ignore' });
  const servidor = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(crt) }, responder);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const porta = servidor.address().port;

  const perfil = path.join(tmp, 'perfil');
  const downloads = path.join(tmp, 'downloads');
  fs.mkdirSync(path.join(perfil, 'Default'), { recursive: true });
  fs.mkdirSync(downloads);
  fs.writeFileSync(path.join(perfil, 'Default', 'Preferences'), JSON.stringify({
    download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true },
    savefile: { default_directory: downloads },
  }));

  const chrome = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-pipe', '--remote-debugging-port=0', '--enable-unsafe-extension-debugging',
    `--user-data-dir=${perfil}`, '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors',
    `--host-resolver-rules=MAP www.nfse.gov.br:443 127.0.0.1:${porta}, MAP * ~NOTFOUND`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const cdp = pipe(chrome);
  const sockets = [];

  try {
    const { id: extId } = await cdp('Extensions.loadUnpacked', { path: ROOT });
    const portFile = path.join(perfil, 'DevToolsActivePort');
    await esperar(() => fs.existsSync(portFile), { msg: 'DevToolsActivePort' });
    const devtools = `http://127.0.0.1:${fs.readFileSync(portFile, 'utf8').split('\n')[0]}`;
    const alvos = async () => (await fetch(`${devtools}/json/list`)).json();

    const worker = await esperar(async () => (await alvos()).find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`), { msg: 'service worker' });
    const sw = conectar(worker.webSocketDebuggerUrl);
    sockets.push(sw);
    await sw.aberto;
    await esperar(() => sw.eval(`typeof chrome !== 'undefined' && !!chrome.tabs`), { msg: 'API chrome no worker' });

    // "Login": o portal falso entrega o cookie de sessão e manda para Emitidas.
    await fetch(`${devtools}/json/new?https://www.nfse.gov.br/EmissorNacional/Login?entrar=1`, { method: 'PUT' });
    const portal = await esperar(() => sw.eval(`chrome.tabs.query({ url: 'https://www.nfse.gov.br/EmissorNacional/Notas/Emitidas*' })
      .then((t) => t[0] && t[0].status === 'complete' ? t[0] : null)`), { msg: 'aba do portal' });
    assert.equal(estado.violacoes.length, 0);
    console.log('✔ portal falso no ar (HTTPS, cookie de sessão)');

    const abrirPopup = async (tabId) => {
      const url = `chrome-extension://${extId}/popup/popup.html?tab=${tabId}`;
      await sw.eval(`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false }).then(() => true)`);
      const alvo = await esperar(async () => (await alvos()).find((t) => t.type === 'page' && t.url === url), { msg: 'popup' });
      const p = conectar(alvo.webSocketDebuggerUrl);
      sockets.push(p);
      await p.aberto;
      await esperar(() => p.eval(`document.readyState === 'complete'`), { msg: 'popup carregado' });
      return p;
    };

    // Fora do portal: aviso para abrir o Emissor Nacional.
    const outra = await sw.eval(`chrome.tabs.create({ url: 'about:blank', active: false }).then((t) => t.id)`);
    const popupFora = await abrirPopup(outra);
    await esperar(() => popupFora.eval(`!document.getElementById('fora').hidden`), { msg: 'aviso fora do portal' });
    assert.match(await popupFora.eval(`document.getElementById('fora-texto').textContent`), /Abra o Emissor Nacional e faça login/);
    assert.equal(await popupFora.eval(`document.getElementById('formulario').hidden`), true);
    await foto(popupFora, '0-fora-do-portal.png');
    const baixarDiag = async (p) => {
      const antes = new Set(fs.readdirSync(downloads));
      await p.eval(`document.getElementById('diagnostico').click(); true`);
      const f = await esperar(() => fs.readdirSync(downloads).find((x) => !antes.has(x) && /^NFSe_diagnostico_.*\.txt$/.test(x)), { msg: 'diagnóstico baixado' });
      await sleep(200);
      return fs.readFileSync(path.join(downloads, f), 'utf8');
    };
    assert.match(await baixarDiag(popupFora), /o popup não está ligado a uma aba do portal/);
    console.log('✔ fora do portal o popup pede para abrir o Emissor Nacional (e o diagnóstico funciona)');

    // No portal: preenche o formulário como o usuário.
    const popup = await abrirPopup(portal.id);
    await esperar(() => popup.eval(`!document.getElementById('formulario').hidden`), { msg: 'formulário' });
    await popup.eval(`(() => {
      const $ = (id) => document.getElementById(id);
      const r = document.querySelector('input[name="modo"][value="intervalo"]');
      r.checked = true; r.dispatchEvent(new Event('change'));
      $('inicio').value = '2026-01-01'; $('fim').value = '2026-03-31';
      $('tipo').value = 'ambas'; $('detalhar').checked = true; $('pausa').value = '0.5';
      return true;
    })()`);
    await foto(popup, '1-formulario.png');
    await popup.eval(`document.getElementById('gerar').click(); true`);
    await sleep(2500);
    await foto(popup, '2-andamento.png');
    const estadoFinal = await esperar(async () => {
      const e = await popup.eval(`chrome.tabs.sendMessage(${portal.id}, { acao: 'estado' })`);
      if (e.fase === 'interrompido') throw Object.assign(new Error(e.mensagem), { fatal: true });
      return e.fase === 'concluido' ? e : null;
    }, { tempo: 120000, passo: 500, msg: 'coleta concluída' }).catch((e) => { throw new Error(`coleta falhou: ${e.message}`); });
    assert.deepEqual(estadoFinal.porTipo, { emitidas: 23, recebidas: 2 });
    assert.equal(estadoFinal.detalhadas, 25);
    await esperar(() => popup.eval(`/Pronto/.test(document.getElementById('status').textContent)`), { msg: 'popup mostrar "Pronto"' });
    await foto(popup, '3-concluido.png');

    const reqs = estado.requisicoes;
    assert.equal(reqs.filter((r) => /\/Download\//.test(r.caminho)).length, 0, 'nunca chama as rotas de download (captcha)');
    assert.ok(reqs.every((r) => r.comCookie), 'todas as requisições levaram o cookie da sessão');
    assert.equal(estado.violacoes.length, 0, `consultas acima de 30 dias: ${estado.violacoes}`);
    assert.ok(reqs.some((r) => /Emitidas/.test(r.caminho) && /[?&]pg=2/.test(r.query)), 'seguiu para a página 2');
    assert.equal(reqs.filter((r) => /Visualizar/.test(r.caminho)).length, 25);
    console.log(`✔ coleta: ${reqs.length} requisições, janelas ≤ 30 dias, paginação, cookie em todas, nenhuma rota de captcha`);

    const nomeE = 'NFSe_11111111000111_emitidas_20260101-20260331.xlsx';
    const nomeR = 'NFSe_11111111000111_recebidas_20260101-20260331.xlsx';
    await esperar(() => [nomeE, nomeR].every((n) => fs.existsSync(path.join(downloads, n))), { msg: 'arquivos baixados' })
      .catch(async (err) => {
        const lista = await sw.eval(`chrome.downloads.search({}).then((d) => d.map((x) => ({ f: x.filename, s: x.state, e: x.error, m: x.mime })))`);
        throw new Error(`${err.message}; downloads: ${JSON.stringify(lista)}`);
      });
    await sleep(300);

    const e = await lerXlsx(path.join(downloads, nomeE));
    assert.deepEqual(e.wb.worksheets.map((w) => w.name), ['Notas', 'Resumo por mês', 'Resumo por tomador']);
    const notas = e.aba('Notas');
    const cab = notas[0];
    assert.equal(notas.length - 1, 23);
    assert.ok(cab.includes('ISS') && cab.includes('Valor líquido'), 'colunas do detalhamento');
    const iSit = cab.indexOf('Situação');
    assert.equal(notas.filter((l) => l[iSit] === 'Cancelada').length, 1);
    const iTom = cab.indexOf('Tomador CNPJ/CPF');
    const iNome = cab.indexOf('Tomador');
    assert.ok(notas.slice(1).every((l) => /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(l[iTom])), 'CNPJ do tomador preenchido (servidor manda só dígitos)');
    assert.ok(notas.slice(1).every((l) => !/\d{11}/.test(l[iNome])), 'nome do tomador sem o CNPJ grudado');
    const ws = e.wb.getWorksheet('Notas');
    assert.equal(ws.views[0].ySplit, 1);
    assert.ok(ws.autoFilter);
    assert.ok(ws.getRow(2).getCell(cab.indexOf('Data de emissão') + 1).value instanceof Date);
    assert.equal(typeof ws.getRow(2).getCell(cab.indexOf('Chave de acesso') + 1).value, 'string');
    const resumo = e.aba('Resumo por mês');
    const total = resumo.find((l) => l[0] === 'Total 2026');
    const somaJan = 21000; // 100 + 200 + … + 2000
    assert.deepEqual(total.slice(0, 4), ['Total 2026', 22, 1, somaJan + 1234.56 + 50]);
    const r = await lerXlsx(path.join(downloads, nomeR));
    assert.equal(r.wb.worksheets[2].name, 'Resumo por prestador');
    assert.equal(r.aba('Notas').length - 1, 2);
    console.log(`✔ Excel: ${nomeE} (23 notas, cancelada fora do total) e ${nomeR} (2 notas)`);

    // Cenário 2: sessão expira no meio da coleta.
    estado.requisicoes = [];
    estado.expirarApos = 3;
    await popup.eval(`document.getElementById('nova').click(); document.getElementById('gerar').click(); true`);
    const interrompido = await esperar(async () => {
      const s = await popup.eval(`chrome.tabs.sendMessage(${portal.id}, { acao: 'estado' })`);
      return s.fase === 'interrompido' ? s : null;
    }, { tempo: 60000, passo: 500, msg: 'interrupção por sessão expirada' });
    assert.match(interrompido.mensagem, /sessão do portal expirou/);
    assert.equal(interrompido.porTipo.emitidas, 21, 'janela de janeiro (2 páginas) e fevereiro coletadas');
    await esperar(() => popup.eval(`!document.getElementById('exportar').hidden`), { msg: 'botão exportar' });
    await foto(popup, '4-sessao-expirada.png');
    const antes = new Set(fs.readdirSync(downloads));
    await popup.eval(`document.getElementById('exportar').click(); true`);
    const parcial = await esperar(() => fs.readdirSync(downloads).find((f) => !antes.has(f) && f.endsWith('.xlsx')), { msg: 'arquivo parcial' });
    await sleep(300);
    assert.match(parcial, /^NFSe_11111111000111_emitidas_20260101-20260331 ?\(1\)\.xlsx$/);
    assert.equal((await lerXlsx(path.join(downloads, parcial))).aba('Notas').length - 1, 21);
    console.log(`✔ sessão expirada: coleta parou com aviso e exportou o parcial (${parcial}, 21 notas)`);

    // Diagnóstico: o que deu errado, sem dados das notas.
    const SEM_DADOS = /\d{50}|CLIENTE FICTICIO|EMPRESA EXEMPLO|USUARIO FICTICIA|ACADEMIA MODELO|11\.111\.111|11111111000111|1\.234,56/;
    const diagTxt = await baixarDiag(popup);
    assert.match(diagTxt, /== Popup/);
    assert.match(diagTxt, /Erros \(1\)[\s\S]*Error\/sessao: A sessão do portal expirou/);
    assert.match(diagTxt, /⇒ \/EmissorNacional\/Login .*tela de login/);
    assert.match(diagTxt, /Emitidas\?busca=&datainicio=01\/01\/2026&datafim=30\/01\/2026&pg=2 → 200 .*5 linha\(s\), total 20, 5 nova\(s\)/);
    assert.match(diagTxt, /situações na listagem \(emitidas\):[\s\S]*P102_NFSE_CANCELADA/);
    assert.match(diagTxt, /marcação da paginação \(emitidas\):\n {2}- <div class="row paginacao">/);
    assert.match(diagTxt, /"porSituacao": \{\s*"normal": 20,\s*"cancelada": 1/);
    assert.doesNotMatch(diagTxt, SEM_DADOS, `dado de nota no diagnóstico: ${diagTxt.match(SEM_DADOS)?.[0]}`);

    // Depois de recarregar a aba, o diagnóstico da execução anterior continua disponível.
    estado.expirarApos = Infinity; // novo login dura
    await sw.eval(`chrome.tabs.update(${portal.id}, { url: 'https://www.nfse.gov.br/EmissorNacional/Login?entrar=1' }).then(() => true)`);
    await esperar(() => sw.eval(`chrome.tabs.get(${portal.id}).then((t) => t.status === 'complete' && /Notas\\/Emitidas/.test(t.url))`), { msg: 'aba recarregada' });
    const popup2 = await abrirPopup(portal.id);
    await esperar(() => popup2.eval(`!document.getElementById('formulario').hidden`), { msg: 'formulário após recarregar' });
    const diag2 = await baixarDiag(popup2);
    assert.match(diag2, /== Execução anterior =+\n\(salvo em [^)]+, antes de a aba ser recarregada\)/);
    assert.match(diag2, /Execução anterior[\s\S]*Error\/sessao/);
    assert.doesNotMatch(diag2, SEM_DADOS);
    const salvo = await sw.eval(`chrome.scripting.executeScript({ target: { tabId: ${portal.id} }, func: () => sessionStorage.getItem('nfse-relatorio:diagnostico') }).then((r) => r[0].result)`);
    assert.ok(salvo && !/\d{50}|\d{14}/.test(salvo), 'diagnóstico salvo na aba já anonimizado');
    if (FOTOS) fs.writeFileSync(path.join(FOTOS, 'diagnostico.txt'), diagTxt);

    // Extensão atualizada sem recarregar a aba: o popup troca o coletor antigo pelo novo.
    const versaoAtual = (await popup2.eval(`chrome.tabs.sendMessage(${portal.id}, { acao: 'ping' })`)).versao;
    assert.match(versaoAtual, /^[0-9a-f]{16}$/);
    await popup2.eval(`chrome.tabs.sendMessage(${portal.id}, { acao: 'versao', versao: 'versao-velha' })`);
    const popup3 = await abrirPopup(portal.id);
    await esperar(() => popup3.eval(`!document.getElementById('formulario').hidden`), { msg: 'formulário com coletor novo' });
    assert.equal((await popup3.eval(`chrome.tabs.sendMessage(${portal.id}, { acao: 'ping' })`)).versao, versaoAtual);
    assert.match(await baixarDiag(popup3), /coletor de versão anterior \(versao-velha\) trocado pela [0-9a-f]{16}/);
    // Coletor antigo que não sabe se desligar (versões anteriores a esta): pede F5.
    await sw.eval(`chrome.scripting.executeScript({ target: { tabId: ${portal.id} }, func: () => {
      chrome.runtime.onMessage.addListener((m, _s, r) => { if (m?.acao === 'ping') { r({ ok: true }); } return false; });
      return true; } }).then(() => true)`);
    await popup3.eval(`chrome.tabs.sendMessage(${portal.id}, { acao: 'desligar' })`); // desliga o atual; sobra só o "antigo"
    const popup4 = await abrirPopup(portal.id);
    await esperar(() => popup4.eval(`!document.getElementById('fora').hidden`), { msg: 'aviso de F5' });
    assert.match(await popup4.eval(`document.getElementById('fora-texto').textContent`), /Recarregue a página do portal \(F5\)/);
    console.log('✔ extensão atualizada sem F5: troca o coletor parado; se for antigo demais, pede para recarregar a aba');
    console.log(`✔ diagnóstico: requisições, erro com pilha, situações e paginação do portal, sem dados das notas; sobrevive a recarregar a aba`);
  } finally {
    sockets.forEach((s) => s.fechar());
    chrome.kill();
    servidor.close();
    await sleep(300);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().then(() => { console.log('e2e ok'); process.exit(0); }, (err) => { console.error('✖', err); process.exit(1); });
