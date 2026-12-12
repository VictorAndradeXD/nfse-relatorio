/* Popup: formulário, progresso e registro. A coleta em si roda no content
 * script da aba do portal (content/coletor.js); o popup só envia comandos e
 * consulta o estado, então pode ser fechado e aberto de novo à vontade. */
'use strict';

const PORTAL = /^https:\/\/www\.nfse\.gov\.br\/EmissorNacional(\/|$|\?)/i;
const LOGIN = /\/EmissorNacional\/Login/i;
const URL_PORTAL = 'https://www.nfse.gov.br/EmissorNacional/';
const ARQUIVOS = [
  'vendor/exceljs.min.js',
  'lib/comum.js',
  'lib/parserTabela.js',
  'lib/parserVisualizar.js',
  'lib/gerarExcel.js',
  'lib/diagnostico.js',
  'content/coletor.js',
];
const PRIMEIRO_ANO = 2022;
const CHAVE_PREFS = 'nfse-relatorio:prefs';

const $ = (id) => document.getElementById(id);
let tabId = null;
let urlDaAba = '';

/* Eventos e erros do próprio popup, para o diagnóstico. */
const eventosPopup = [];
function registrar(texto, erro) {
  eventosPopup.push(`${new Date().toLocaleTimeString('pt-BR')} ${texto}${erro ? `: ${erro.message || erro}${erro.stack ? `\n    ${String(erro.stack).split('\n').slice(1, 6).join('\n    ')}` : ''}` : ''}`);
}
window.addEventListener('error', (e) => registrar('erro não tratado no popup', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => registrar('promessa rejeitada no popup', e.reason));
let formularioAberto = false;
let ultimoLog = '';

const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const isoParaBR = (iso) => iso.split('-').reverse().join('/');

function mostrar(secao) {
  for (const id of ['fora', 'formulario', 'andamento']) $(id).hidden = id !== secao;
}

async function abaAlvo() {
  const fixa = new URLSearchParams(location.search).get('tab'); // usado pelo teste e2e
  if (fixa) return chrome.tabs.get(Number(fixa));
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

const enviar = (msg) => chrome.tabs.sendMessage(tabId, msg);

/** Impressão digital dos arquivos injetados: muda a cada atualização da extensão. */
async function versaoDosArquivos() {
  const textos = await Promise.all(ARQUIVOS.map((f) => fetch(chrome.runtime.getURL(f)).then((r) => r.text())));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(textos.join('\0')));
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Garante um coletor da versão atual na aba. Devolve true, false (falhou)
 * ou 'recarregar' (há um coletor antigo que não sabe se desligar: precisa de F5).
 */
async function garantirColetor() {
  const versao = await versaoDosArquivos();
  let ping = null;
  try { ping = await enviar({ acao: 'ping' }); } catch (_) { /* ainda não injetado */ }
  if (ping?.ok && ping.versao === versao) return true;
  if (ping?.ok) {
    if (ping.rodando) { registrar(`coletor de versão anterior (${ping.versao || 'antiga'}) em plena coleta: mantido até terminar`); return true; }
    const r = await enviar({ acao: 'desligar' }).catch(() => null);
    if (!r?.ok) { registrar(`coletor de versão anterior (${ping.versao || 'antiga'}) não aceita troca`); return 'recarregar'; }
    registrar(`coletor de versão anterior (${ping.versao}) trocado pela ${versao}`);
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ARQUIVOS });
    await enviar({ acao: 'versao', versao });
  } catch (e) {
    registrar('falha ao injetar o coletor', e);
    return false;
  }
  try { return !!(await enviar({ acao: 'ping' }))?.ok; } catch (e) { registrar('coletor injetado mas não respondeu', e); return false; }
}

/* ---------- preferências (localStorage da própria extensão) ---------- */

function carregarPrefs() {
  try { return JSON.parse(localStorage.getItem(CHAVE_PREFS)) || {}; } catch (_) { return {}; }
}
function salvarPrefs(p) { localStorage.setItem(CHAVE_PREFS, JSON.stringify(p)); }

function prepararFormulario() {
  const anoAtual = Number(hojeISO().slice(0, 4));
  for (let a = anoAtual; a >= PRIMEIRO_ANO; a -= 1) $('ano').add(new Option(String(a), String(a)));
  const p = carregarPrefs();
  if (p.modo) document.querySelector(`input[name="modo"][value="${p.modo}"]`).checked = true;
  if (p.ano && [...$('ano').options].some((o) => o.value === String(p.ano))) $('ano').value = String(p.ano);
  $('inicio').value = p.inicio || `${anoAtual}-01-01`;
  $('fim').value = p.fim || hojeISO();
  if (p.tipo) $('tipo').value = p.tipo;
  $('detalhar').checked = !!p.detalhar;
  if (p.pausa) $('pausa').value = p.pausa;
  atualizarModo();
}

function atualizarModo() {
  const intervalo = document.querySelector('input[name="modo"]:checked').value === 'intervalo';
  $('intervalo').classList.toggle('desativado', !intervalo);
  $('ano').classList.toggle('desativado', intervalo);
  $('inicio').disabled = !intervalo;
  $('fim').disabled = !intervalo;
  $('ano').disabled = intervalo;
}

/** Lê o formulário e devolve os parâmetros da coleta (ou lança erro legível). */
function lerFormulario() {
  const modo = document.querySelector('input[name="modo"]:checked').value;
  const hoje = hojeISO();
  let inicio; let fim; let rotulo;
  if (modo === 'ano') {
    const ano = $('ano').value;
    inicio = `${ano}-01-01`;
    fim = `${ano}-12-31` < hoje ? `${ano}-12-31` : hoje;
    rotulo = ano;
  } else {
    inicio = $('inicio').value;
    fim = $('fim').value;
    if (!inicio || !fim) throw new Error('Preencha a data inicial e a final.');
    if (inicio > fim) throw new Error('A data inicial precisa ser anterior à final.');
    rotulo = `${inicio.replace(/-/g, '')}-${fim.replace(/-/g, '')}`;
  }
  const pausa = Number($('pausa').value);
  if (!(pausa >= 0.5 && pausa <= 10)) throw new Error('A pausa precisa estar entre 0,5 e 10 segundos.');
  const tipo = $('tipo').value;
  salvarPrefs({ modo, ano: $('ano').value, inicio: $('inicio').value, fim: $('fim').value, tipo, detalhar: $('detalhar').checked, pausa });
  return {
    inicio,
    fim,
    rotulo,
    periodoTexto: `${isoParaBR(inicio)} a ${isoParaBR(fim)}`,
    tipos: tipo === 'ambas' ? ['emitidas', 'recebidas'] : [tipo],
    detalhar: $('detalhar').checked,
    pausaMs: Math.round(pausa * 1000),
  };
}

/* ---------- andamento ---------- */

const TEXTO_FASE = {
  listando: 'Consultando as listagens do portal…',
  detalhando: 'Abrindo as notas uma a uma…',
  gerando: 'Gerando o Excel…',
};

function renderizar(e) {
  if (e.fase === 'ocioso' || formularioAberto) { mostrar('formulario'); return; }
  mostrar('andamento');
  const rodando = ['listando', 'detalhando', 'gerando'].includes(e.fase);
  $('status').textContent = TEXTO_FASE[e.fase] || e.mensagem || e.fase;
  $('status').classList.toggle('erro', e.fase === 'interrompido');
  const { atual, total } = e.progresso;
  $('barra').max = Math.max(total, 1);
  $('barra').value = e.fase === 'concluido' ? $('barra').max : atual;
  const etapa = e.fase === 'listando' ? `Consulta ${atual} de ${total}. `
    : e.fase === 'detalhando' ? `Nota ${atual} de ${total}. ` : '';
  const partes = [];
  if (e.parametros?.tipos.includes('emitidas')) partes.push(`${e.porTipo.emitidas} emitida(s)`);
  if (e.parametros?.tipos.includes('recebidas')) partes.push(`${e.porTipo.recebidas} recebida(s)`);
  $('contagem').textContent = `${etapa}${partes.join(', ')}${e.detalhadas ? `; ${e.detalhadas} detalhada(s)` : ''}.`;

  $('cancelar').hidden = !rodando;
  $('exportar').hidden = rodando || e.total === 0 || !['interrompido', 'cancelado'].includes(e.fase);
  $('nova').hidden = rodando;

  const chave = `${e.log.length}|${e.log.at(-1)?.texto}`;
  if (chave !== ultimoLog) {
    ultimoLog = chave;
    const ol = $('log');
    ol.replaceChildren(...e.log.map((l) => {
      const li = document.createElement('li');
      li.className = l.nivel;
      const t = document.createElement('time');
      t.textContent = l.hora;
      li.append(t, document.createTextNode(l.texto));
      return li;
    }));
    ol.scrollTop = ol.scrollHeight;
  }
}

async function atualizar() {
  try {
    renderizar(await enviar({ acao: 'estado' }));
  } catch (e) {
    if (!$('fora').hidden) return;
    registrar('perdeu a conexão com a aba do portal', e);
    $('fora-texto').textContent = 'A página do portal foi recarregada ou fechada. Abra o popup de novo.';
    mostrar('fora');
  }
}

/* ---------- eventos ---------- */

function ligarEventos() {
  document.querySelectorAll('input[name="modo"]').forEach((r) => r.addEventListener('change', atualizarModo));
  $('abrir-portal').addEventListener('click', () => chrome.tabs.create({ url: URL_PORTAL }));

  $('formulario').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('erro-form').hidden = true;
    let parametros;
    try { parametros = lerFormulario(); } catch (e) {
      $('erro-form').textContent = e.message;
      $('erro-form').hidden = false;
      return;
    }
    $('gerar').disabled = true;
    const r = await enviar({ acao: 'iniciar', parametros }).catch((e) => ({ ok: false, erro: e.message }));
    $('gerar').disabled = false;
    if (!r?.ok) {
      $('erro-form').textContent = r?.erro || 'Não foi possível iniciar.';
      $('erro-form').hidden = false;
      return;
    }
    formularioAberto = false;
    ultimoLog = '';
    atualizar();
  });

  $('cancelar').addEventListener('click', () => enviar({ acao: 'cancelar' }));
  $('diagnostico').addEventListener('click', baixarDiagnostico);
  $('nova').addEventListener('click', () => { formularioAberto = true; mostrar('formulario'); });
  $('exportar').addEventListener('click', async () => {
    $('exportar').disabled = true;
    const r = await enviar({ acao: 'exportar' }).catch((e) => ({ ok: false, erro: e.message }));
    $('exportar').disabled = false;
    if (!r?.ok) { $('status').textContent = r?.erro || 'Não foi possível exportar.'; registrar('exportar falhou', r?.erro); }
  });
}

/** Junta o diagnóstico do coletor (aba do portal) com o do popup e baixa um .txt. */
async function baixarDiagnostico() {
  const { anonimizar } = globalThis.NFSe.diagnostico;
  let coletor;
  if (tabId == null) coletor = '(o popup não está ligado a uma aba do portal)';
  else {
    try {
      const r = await enviar({ acao: 'diagnostico' });
      coletor = r?.ok ? r.texto : `(o coletor falhou ao montar o diagnóstico: ${r?.erro})`;
    } catch (e) {
      coletor = `(coletor inacessível: ${e.message})`;
    }
  }
  let caminho = '';
  // só registra o endereço se for o portal; outras abas não são da conta de ninguém
  if (!urlDaAba) caminho = '(sem aba)';
  else if (PORTAL.test(urlDaAba)) caminho = new URL(urlDaAba).pathname;
  else caminho = '(outra página, fora do portal)';
  const popup = [
    '== Popup ' + '='.repeat(55),
    `extensão: ${chrome.runtime.getManifest().version}`,
    `navegador: ${navigator.userAgent}`,
    `aba: ${caminho}`,
    `tela visível: ${['fora', 'formulario', 'andamento'].find((id) => !$(id).hidden) || '?'}`,
    `texto da tela: ${$('fora').hidden ? $('status').textContent : $('fora-texto').textContent}`,
    'eventos do popup:',
    ...(eventosPopup.length ? eventosPopup.map((l) => `  ${l}`) : ['  (nenhum)']),
  ].join('\n');
  const texto = anonimizar(`${popup}\n\n${coletor}`);
  const agora = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().replace(/[-:]/g, '').slice(0, 15).replace('T', '-');
  try {
    await chrome.downloads.download({
      url: `data:text/plain;charset=utf-8,${encodeURIComponent(texto)}`,
      filename: `NFSe_diagnostico_${agora}.txt`,
      conflictAction: 'uniquify',
      saveAs: false,
    });
    $('diagnostico').textContent = 'Diagnóstico baixado ✓';
    setTimeout(() => { $('diagnostico').textContent = 'Baixar diagnóstico'; }, 3000);
  } catch (e) {
    registrar('falha ao baixar o diagnóstico', e);
    $('diagnostico').textContent = 'Falhou; tente de novo';
  }
}

async function iniciar() {
  ligarEventos();
  const tab = await abaAlvo();
  urlDaAba = tab?.url || '';
  if (!tab || !PORTAL.test(tab.url || '')) {
    mostrar('fora');
    return;
  }
  tabId = tab.id;
  if (LOGIN.test(tab.url)) {
    $('fora-texto').textContent = 'Faça login no Emissor Nacional e abra o popup de novo.';
    $('abrir-portal').hidden = true;
    mostrar('fora');
    return;
  }
  prepararFormulario();
  const coletor = await garantirColetor();
  if (coletor === 'recarregar') {
    $('fora-texto').textContent = 'A extensão foi atualizada. Recarregue a página do portal (F5) e abra o popup de novo.';
    $('abrir-portal').hidden = true;
    mostrar('fora');
    return;
  }
  if (!coletor) {
    $('fora-texto').textContent = 'Não consegui me conectar à página do portal. Recarregue a página (F5) e tente de novo.';
    $('abrir-portal').hidden = true;
    mostrar('fora');
    return;
  }
  await atualizar();
  setInterval(atualizar, 500);
}

iniciar();
