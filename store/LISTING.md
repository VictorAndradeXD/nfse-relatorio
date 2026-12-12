# Textos para a Chrome Web Store

Tudo o que o painel de desenvolvedor pede, pronto para copiar e colar. O pacote sai de `npm run zip` (`nfse-relatorio.zip`).

## Pendências antes de enviar

- **Política de privacidade em URL pública.** A loja pede um link. Publique o `PRIVACIDADE.md` (por exemplo no GitHub, se o repositório for público) e use esse endereço.
- **Capturas de tela** de 1280×800 ou 640×400 (pelo menos 1). `FOTOS=pasta npm run test:e2e` salva o popup em cada estado, com dados fictícios, como ponto de partida.
- **Bloco promocional** de 440×280 (opcional).
- **Conta de desenvolvedor** na Chrome Web Store (taxa única) ou no Microsoft Partner Center, para o Edge (gratuito).

## Página da loja

**Nome:** NFS-e Relatório para o Emissor Nacional

**Resumo** (até 132 caracteres):

> Gera um Excel das suas NFS-e emitidas e recebidas no Emissor Nacional, sem o limite de 30 dias. Tudo no seu navegador.

**Categoria:** Ferramentas (Productivity → Tools)

**Idioma:** Português (Brasil)

**Descrição:**

> Precisa das suas NFS-e do ano inteiro numa planilha? O filtro do Emissor Nacional só aceita 30 dias por consulta. Esta extensão faz as consultas por você e entrega um Excel pronto.
>
> COMO USAR
> • Entre no Emissor Nacional (www.nfse.gov.br/EmissorNacional) normalmente
> • Clique no ícone da extensão, escolha o ano ou o período e o tipo de nota
> • Clique em "Gerar Excel" e acompanhe o progresso
>
> O QUE VEM NA PLANILHA
> • Aba "Notas": uma linha por nota, com número, datas, competência, prestador, tomador, valor e chave de acesso
> • Opção "Detalhar nota a nota": ISS, alíquota, ISS retido, IRRF, PIS/COFINS/CSLL e INSS retidos, código e descrição do serviço, valor líquido
> • Aba "Resumo por mês" com total do ano e aba "Resumo por tomador"
> • Datas e valores prontos para somar e filtrar; CNPJ, CPF e chave de acesso como texto
> • Notas canceladas destacadas e fora dos totais
>
> SEGURANÇA E PRIVACIDADE
> • Usa a sessão que você já abriu: não pede senha nem certificado
> • Nenhum dado sai do seu computador: sem servidor, sem analytics, sem terceiros
> • Só lê: não emite, cancela nem altera notas
> • Faz uma pausa entre as consultas para não sobrecarregar o portal
>
> Extensão não oficial, sem vínculo com a Receita Federal, o Comitê Gestor da NFS-e ou o gov.br.

## Privacidade (aba "Privacy practices")

**Finalidade única:**

> Gerar uma planilha Excel com as NFS-e do usuário a partir das páginas do Emissor Nacional, na sessão que o próprio usuário abriu.

**Justificativa das permissões:**

| Permissão | Justificativa |
|---|---|
| `activeTab` | Acessar a aba do Emissor Nacional em que o usuário abriu o popup. |
| `scripting` | Injetar na aba do portal o script que lê as listagens e as notas. |
| `downloads` | Salvar a planilha .xlsx gerada na pasta de downloads do usuário. |
| Host `https://www.nfse.gov.br/*` | Ler as páginas do Emissor Nacional (listagem e visualização das notas) com a sessão do usuário. Nenhum outro site é acessado. |

**Código remoto:** Não. Todo o código, inclusive a biblioteca ExcelJS, está no pacote.

**Uso de dados:** marque que a extensão lida com "Informações financeiras e de pagamento" (dados de notas fiscais), mas:

- [x] Não vendo nem transfiro dados de usuários a terceiros, fora dos casos de uso aprovados
- [x] Não uso nem transfiro dados de usuários para fins não relacionados à finalidade única do item
- [x] Não uso nem transfiro dados de usuários para determinar capacidade de crédito ou para empréstimos

Observação para o revisor: os dados são lidos do portal e processados só no navegador; a única saída é o arquivo baixado pelo próprio usuário.

**URL da política de privacidade:** (endereço público do `PRIVACIDADE.md`)
