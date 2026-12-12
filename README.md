# NFS-e Relatório

[![Testes](https://github.com/VictorAndradeXD/nfse-relatorio/actions/workflows/test.yml/badge.svg)](https://github.com/VictorAndradeXD/nfse-relatorio/actions/workflows/test.yml)

Extensão para Chrome e Edge (Manifest V3) que gera uma planilha Excel (.xlsx) com as suas NFS-e **emitidas** e **recebidas** no [Emissor Nacional](https://www.nfse.gov.br/EmissorNacional), para um ano inteiro ou qualquer período. O filtro do portal aceita no máximo 30 dias por consulta; a extensão faz as consultas por você.

- Usa a sessão que você já abriu no portal. **Não faz login, não pede senha nem certificado.**
- **Nenhum dado sai do seu computador**: sem servidor, sem analytics, sem terceiros. A planilha é montada no próprio navegador.
- Extensão **não oficial**, sem vínculo com a Receita Federal, o Comitê Gestor da NFS-e ou o gov.br.

## Instalação

A extensão ainda não está na Chrome Web Store; instale em modo desenvolvedor, leva um minuto:

1. **Baixe o [`nfse-relatorio.zip`](https://github.com/VictorAndradeXD/nfse-relatorio/releases/latest/download/nfse-relatorio.zip)** (versão mais recente; outras em [Releases](https://github.com/VictorAndradeXD/nfse-relatorio/releases)) e descompacte numa pasta que você não vá apagar, por exemplo `Documentos/nfse-relatorio`. O navegador carrega a extensão dessa pasta toda vez que abre.
2. **Chrome:** abra `chrome://extensions`, ligue o **Modo do desenvolvedor** (canto superior direito) e clique em **Carregar sem compactação**. Escolha a pasta descompactada (a que tem o `manifest.json`).
   **Edge:** abra `edge://extensions`, ligue o **Modo de desenvolvedor** e clique em **Carregar descompactada**.
3. Fixe o ícone da extensão na barra (ícone de quebra-cabeça → alfinete).

O Chrome pode mostrar de vez em quando um aviso sobre extensões em modo desenvolvedor; é esperado para extensões instaladas fora da loja.

Para atualizar, baixe o zip novo, descompacte por cima da mesma pasta e clique no botão de recarregar da extensão em `chrome://extensions`. O popup percebe quando a aba do portal ainda tem a versão anterior e a troca sozinho (ou pede um F5, se não conseguir).

## Como usar

1. Entre no Emissor Nacional com a sua conta gov.br, como de costume.
2. Com a aba do portal aberta, clique no ícone da extensão. Fora do portal ela mostra "Abra o Emissor Nacional e faça login".
3. Escolha:
   - **Período:** um ano (vai até hoje, se for o ano atual) ou um intervalo de datas. A data é a de **emissão** da nota, como no filtro do portal.
   - **Notas:** emitidas, recebidas ou as duas (dois arquivos).
   - **Detalhar nota a nota:** abre cada nota para trazer ISS, alíquota, retenções, código e descrição do serviço etc. É mais lento: uma consulta por nota.
   - **Pausa entre consultas:** 1 segundo por padrão, para não sobrecarregar o portal.
4. Clique em **Gerar Excel**. A barra mostra o progresso e o registro mostra cada etapa. Pode fechar o popup: a coleta continua na aba do portal (só não feche nem recarregue a aba). Abra o popup de novo para acompanhar.
5. No fim, o arquivo vai para a pasta de downloads: `NFSe_<CNPJ>_<emitidas|recebidas>_<ano>.xlsx` (com intervalo de datas: `..._AAAAMMDD-AAAAMMDD.xlsx`).

Se a sessão do portal expirar no meio, a coleta para e avisa. O botão **Exportar o que já foi coletado** gera a planilha com o que já veio; depois é só entrar de novo e gerar outra vez.

## Se algo der errado

Clique em **Baixar diagnóstico**, no rodapé do popup. Sai um `NFSe_diagnostico_<data>.txt` com:

- as versões da extensão e do navegador e os parâmetros da coleta;
- o registro completo e cada erro com a pilha técnica;
- cada requisição feita ao portal (caminho, status, redirecionamento, tempo, tamanho e quantas notas a página trouxe);
- como o portal marcou situações e paginação, e quais campos não foram encontrados na tela Visualizar;
- a estrutura (seletores, títulos de seção, rótulos) de qualquer página que a extensão não reconheceu.

O diagnóstico **não leva dados das notas**: nomes, valores e endereços não entram, e chaves de acesso, CNPJ, CPF e e-mails são mascarados. Pode ser enviado a quem for investigar. Ele continua disponível mesmo se a aba do portal for recarregada (fica no armazenamento da sessão da própria aba) e o botão funciona até quando a extensão não consegue se conectar ao portal.

Para ir mais fundo: F12 na aba do portal → Console (erros com o prefixo `[NFS-e Relatório]`) e aba Network com filtro `Notas`.

## O que vem na planilha

**Aba "Notas"**: uma linha por nota, com cabeçalho em negrito e congelado, filtro automático e larguras ajustadas.

| Sempre | Com "Detalhar nota a nota" |
|---|---|
| Número, situação, data de emissão, competência | Série e número da DPS, município de incidência |
| Prestador e tomador (CNPJ/CPF e nome) | Código e descrição da tributação nacional, descrição do serviço |
| Município emissor, valor do serviço | Descontos, deduções/ajustes da BC, base de cálculo, alíquota, ISS, ISS retido (sim/não) |
| Chave de acesso | IRRF, PIS/COFINS/CSLL retidos, INSS retido, total de retenções federais, valor líquido |

Datas são datas de verdade (dd/mm/aaaa), valores são números (formato 1.234,56) e CNPJ/CPF e chave de acesso são texto, para o Excel não estragar. Notas **canceladas** (e substituídas) ficam destacadas em vermelho e **fora dos totais**.

**Aba "Resumo por mês"**: por competência, quantidade de notas, canceladas, valor total e, com detalhamento, ISS, ISS retido, retenções federais e valor líquido, com linha de total do ano.

**Aba "Resumo por tomador"** (nas recebidas, "por prestador"): quantidade e valor total por cliente/fornecedor, do maior para o menor.

## Como funciona

A coleta roda num content script dentro da aba do portal, na mesma origem e com os cookies da sessão aberta:

1. divide o período em janelas de até 30 dias;
2. para cada janela, pede a listagem como o filtro do portal faz: `GET /EmissorNacional/Notas/Emitidas` (ou `Recebidas`) com `datainicio`, `datafim` (dd/mm/aaaa) e `pg` para as páginas seguintes (15 notas por página);
3. lê a tabela e tira a chave de acesso (50 dígitos) dos links de cada linha, deduplicando por ela;
4. com "Detalhar", abre a tela **Visualizar** de cada nota (`/Notas/Visualizar/Index/{chave}`), que mostra o conteúdo do XML no leiaute nacional;
5. monta o .xlsx com [ExcelJS](https://github.com/exceljs/exceljs) e entrega ao Chrome para baixar.

**Por que não baixa o XML?** O portal exige um captcha (hCaptcha) a cada download de XML ou DANFS-e. A tela Visualizar traz os mesmos dados e não pede captcha, então a extensão nunca chama as rotas de download. Se um dia o portal passar a pedir captcha também na tela Visualizar, a extensão para e avisa.

## Limitações

- **Data de emissão, não competência.** O filtro do portal é por data de emissão. Uma nota de competência dezembro emitida em janeiro entra no ano seguinte. Para pegar esses casos, use um intervalo que avance alguns dias no ano seguinte e filtre pela competência no Excel.
- **Detalhar é lento**: uma consulta por nota. Com a pausa de 1 s, 500 notas levam uns 9 minutos.
- **PIS, COFINS e CSLL retidos vêm somados**, porque a própria NFS-e (leiaute 1.01) traz só o total de "Contribuições Sociais - Retidas".
- **Deduções:** a coluna usa o campo de dedução/redução quando ele aparece na nota; se não, "Total Ajustes BC ISSQN".
- **Sem detalhamento, ISS e retenções não aparecem**: a listagem do portal não mostra esses valores.
- **Mudanças no portal** podem quebrar a leitura. Os seletores usados estão documentados no começo de `lib/parserTabela.js` e `lib/parserVisualizar.js`. Se o portal ignorar a paginação, a extensão avisa no registro que podem faltar notas.
- A extensão não emite, cancela nem altera notas: só lê.

## Privacidade

Veja [PRIVACIDADE.md](PRIVACIDADE.md). Em resumo: os dados das notas só existem na memória da aba do portal enquanto a planilha é montada e no arquivo que vai para a sua pasta de downloads. A extensão não tem servidor e não envia nada a ninguém.

Permissões pedidas:

| Permissão | Para quê |
|---|---|
| `activeTab`, `scripting` | Injetar o coletor na aba do portal quando você abre o popup |
| `downloads` | Salvar o .xlsx na pasta de downloads |
| `https://www.nfse.gov.br/*` | Ler as páginas do Emissor Nacional com a sua sessão |

## Desenvolvimento

Requer Node (fixado em `mise.toml`) e Chrome ou Chromium para o teste ponta a ponta.

```sh
npm install
npm test            # testes unitários dos parsers e do gerador de Excel (jsdom + exceljs)
npm run test:e2e    # Chrome headless contra um portal falso em HTTPS montado com as fixtures
npm run zip         # gera nfse-relatorio.zip para a Chrome Web Store
```

Outros scripts:

- `npm run fixtures`: recria `test/fixtures/` a partir de páginas reais do portal salvas em `amostras/` (Ctrl+S nas telas Emitidas, Recebidas e Visualizar). Troca CNPJ, CPF, nomes, endereços, e-mails, telefones e chaves por dados fictícios e falha se algum valor real sobrar. A pasta `amostras/` fica fora do git.
- `npm run vendor`: copia o ExcelJS de `node_modules` para `vendor/` (MV3 não permite script remoto).
- `npm run icons`: redesenha os ícones.

```
manifest.json
background.js           service worker: só baixa o .xlsx gerado na aba
popup/                  formulário, progresso e registro
content/coletor.js      coleta na aba do portal (janelas, paginação, detalhes, sessão)
lib/comum.js            números/datas BR, janelas de 30 dias, situação, chave de acesso
lib/parserTabela.js     listagem Emitidas/Recebidas
lib/parserVisualizar.js tela Visualizar (substitui a leitura do XML, que exige captcha)
lib/gerarExcel.js       planilha com ExcelJS
lib/diagnostico.js      relatório de diagnóstico (anonimizado)
vendor/                 ExcelJS empacotado
test/                   testes unitários, e2e e fixtures anonimizadas
store/                  textos para a Chrome Web Store
```

## Licença

MIT. O ExcelJS também é MIT (`vendor/exceljs.LICENSE`).
