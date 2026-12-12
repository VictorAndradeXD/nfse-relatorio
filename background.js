/* Service worker: só baixa o .xlsx que o coletor gerou na aba do portal.
 * Content scripts não têm acesso a chrome.downloads, por isso a ponte.
 * Aceita apenas planilhas (data: URL .xlsx) vindas de abas do nfse.gov.br. */
'use strict';

const PORTAL = /^https:\/\/www\.nfse\.gov\.br\//;
const XLSX = 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,';

chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
  if (msg?.acao !== 'baixar') return false;
  const origem = remetente.url || remetente.tab?.url || '';
  if (!PORTAL.test(origem) || typeof msg.url !== 'string' || !msg.url.startsWith(XLSX)) {
    responder({ ok: false, erro: 'pedido de download recusado' });
    return false;
  }
  const nome = String(msg.nome || 'NFSe.xlsx').replace(/[^\w.-]+/g, '_');
  chrome.downloads.download({ url: msg.url, filename: nome, conflictAction: 'uniquify', saveAs: false })
    .then((id) => responder({ ok: true, id }), (e) => responder({ ok: false, erro: e.message }));
  return true;
});
