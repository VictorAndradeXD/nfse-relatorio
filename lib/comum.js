/* Funções compartilhadas: números e datas no formato brasileiro, janelas de
 * 30 dias, situação da nota e leitura da chave de acesso.
 * Funciona no navegador (globalThis.NFSe.comum) e no Node (require). */
(function (raiz, fabrica) {
  const mod = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (raiz.NFSe = raiz.NFSe || {}).comum = mod;
})(globalThis, function () {
  'use strict';

  const DIA_MS = 86400000;

  /** Maiúsculas, sem acento e com espaços simples: para comparar rótulos. */
  function normalizar(s) {
    return String(s ?? '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, ' ').trim().toUpperCase();
  }

  /** Texto visível de um elemento, com espaços simples. */
  function texto(el) {
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');

  /**
   * "1.234,56" → 1234.56; "-", "" ou texto sem número → null.
   * Aceita também o formato cru que o servidor às vezes manda antes do JS do
   * portal formatar: "1234.56" (ponto decimal, sem vírgula, 1 ou 2 casas).
   */
  function numeroBR(s) {
    const t = String(s ?? '').replace(/[R$\s]/g, '');
    if (!/\d/.test(t)) return null;
    if (/^-?\d+\.\d{1,2}$/.test(t)) return Number(t);
    const n = Number(t.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  /** "01/12/2026", "01/12/2026 às 12:34:48-03:00" ou "16/11/26 17:15" → "2026-12-01". */
  function dataBR(s) {
    const m = String(s ?? '').match(/(\d{2})\/(\d{2})\/(\d{4}|\d{2})(?!\d)/);
    if (!m) return null;
    const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${ano}-${m[2]}-${m[1]}`;
  }

  /** "12/2026" → "2026-12". */
  function competenciaBR(s) {
    const m = String(s ?? '').match(/(\d{2})\/(\d{4})/);
    return m ? `${m[2]}-${m[1]}` : null;
  }

  /** "2026-12-01" → "01/12/2026". */
  function isoParaBR(iso) {
    const [a, m, d] = iso.split('-');
    return `${d}/${m}/${a}`;
  }

  const isoParaUTC = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  const utcParaISO = (ms) => new Date(ms).toISOString().slice(0, 10);

  /**
   * Divide [inicio, fim] (ISO, inclusivo) em janelas de no máximo `dias` dias
   * corridos, contando o primeiro e o último dia. O portal aceita até 30.
   */
  function janelas(inicioISO, fimISO, dias = 30) {
    let ini = isoParaUTC(inicioISO);
    const fim = isoParaUTC(fimISO);
    if (!(ini <= fim)) throw new Error('A data inicial precisa ser anterior ou igual à final.');
    const lista = [];
    while (ini <= fim) {
      const f = Math.min(ini + (dias - 1) * DIA_MS, fim);
      lista.push({ inicio: isoParaBR(utcParaISO(ini)), fim: isoParaBR(utcParaISO(f)) });
      ini = f + DIA_MS;
    }
    return lista;
  }

  /**
   * Situação a partir do que a linha/tela mostra: atributo data-situacao
   * (ex. "P107_NFSE_MEI_GERADA"), tooltip do ícone ("NFS-e cancelada") ou nome
   * do arquivo do ícone ("tb-cancelada.svg").
   * Canceladas e substituídas ficam fora dos totais.
   */
  function classificarSituacao(...pistas) {
    const t = normalizar(pistas.filter(Boolean).join(' | '));
    if (/SUBSTITUIDA/.test(t)) return { codigo: 'substituida', rotulo: 'Substituída', ativa: false };
    if (/CANCELAD/.test(t)) return { codigo: 'cancelada', rotulo: 'Cancelada', ativa: false };
    if (/EM SUBSTITUICAO|TB-SUBS/.test(t)) return { codigo: 'substituta', rotulo: 'Substituta', ativa: true };
    return { codigo: 'normal', rotulo: 'Normal', ativa: true };
  }

  /**
   * Chave de acesso da NFS-e (50 dígitos):
   * cMun(7) tpAmb(1) tpInsc(1) inscrição do emitente(14) nNFSe(13) AAMM(4) código(9) DV(1).
   */
  function lerChave(chave) {
    const c = soDigitos(chave);
    if (c.length !== 50) return null;
    const insc = c.slice(9, 23);
    return {
      municipio: c.slice(0, 7),
      emitenteDoc: c[8] === '1' ? insc.slice(3) : insc, // 1 = CPF (com 3 zeros à esquerda), 2 = CNPJ
      numero: String(Number(c.slice(23, 36))),
      anoMes: `20${c.slice(36, 38)}-${c.slice(38, 40)}`,
    };
  }

  /** Extrai a primeira chave de 50 dígitos de um texto/URL. */
  function chaveDe(s) {
    const m = String(s ?? '').match(/(?<!\d)\d{50}(?!\d)/);
    return m ? m[0] : null;
  }

  function formatarDoc(d) {
    const s = soDigitos(d);
    if (s.length === 14) return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
    if (s.length === 11) return `${s.slice(0, 3)}.${s.slice(3, 6)}.${s.slice(6, 9)}-${s.slice(9)}`;
    return String(d ?? '');
  }

  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    normalizar, texto, soDigitos, numeroBR, dataBR, competenciaBR, isoParaBR, janelas,
    classificarSituacao, lerChave, chaveDe, formatarDoc, dormir,
  };
});
