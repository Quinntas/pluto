<img src="assets/icon.svg" width="64" height="64" alt="">

# Plutus

Um painel de finanças pessoal, privado e local: gastos, assinaturas, fluxo de caixa, investimentos, projeções Monte Carlo e metas com sugestões ranqueadas. Os bancos chegam pelo [Pluggy](https://pluggy.ai), os dados ficam num SQLite na sua máquina (ou no Turso, se quiser na nuvem) e uma senha mestra protege todas as telas.

## Rodando

```sh
bun install
cp .env.example .env        # preencha PLUGGY_CLIENT_ID e PLUGGY_SECRET
bun run build
bun run start               # http://127.0.0.1:4600
```

Na primeira visita você escolhe a senha mestra. Não há recuperação por email: se esquecer, rode `bun run reset-password` na máquina que roda o Plutus.

Para testar tudo com dados inventados:

```sh
bun run build && bun run demo   # http://127.0.0.1:4601, senha demo-demo
```

Durante o desenvolvimento, `bun run dev` serve o app em http://localhost:4610 com hot reload.

## Pessoas

O seletor no topo da barra lateral mostra **Todos** ou só uma pessoa. Cada conexão de banco pertence a alguém (troque em **Ajustes → Bancos**). Transferências entre vocês dois só somem dos totais quando as contas das duas pessoas estão no escopo. Renda de quem ainda não tem banco conectado fica fora da projeção, com um aviso em **Renda e fluxo**.

## Conectando os bancos

Em **Ajustes → Bancos**, use **Banco de <pessoa>** e escolha **Meu Pluggy** para trazer C6 e Inter pelo Open Finance (grátis para uso pessoal, só leitura, consentimento de 12 meses). Cada pessoa entra com o próprio login. O Plutus sincroniza um ano de histórico na primeira vez e depois a cada poucas horas, relendo as últimas três semanas para pegar correções do banco. Categorias, notas e regras que você mudar sobrevivem a toda sincronização.

Bancos que o Pluggy não cobre entram por extrato OFX ou CSV em **Ajustes → Contas → Importar extrato**. Importar o mesmo arquivo duas vezes não duplica nada.

### Holerites (Deel)

Coloque os PDFs dos holerites, soltos ou num `.zip`, na pasta `deel/` (não vai para o git). O Plutus lê a pasta ao iniciar e só importa arquivos novos. Uma subpasta com o nome de uma pessoa (`deel/Ana/`) marca os holerites dela. Também dá para enviar pela página **Renda e fluxo**.

Dos holerites saem o salário líquido típico, o último reajuste, INSS e IR do ano, FGTS e os extras do ano (13º, férias, abono). Os extras entram na projeção no mês em que costumam cair e crescem junto com o salário. Os depósitos do salário na conta são reconhecidos pelo valor do holerite.

### Sua planilha

`data/seed.json` (não vai para o git) guarda pessoas, salários, contas e assinaturas da planilha de orçamento. Ele é carregado uma vez num banco novo. Depois, edite tudo em **Assinaturas**.

## Resumo

A página **Resumo** é a visão direta de um mês: quanto entrou, quanto saiu e quanto sobrou (ou faltou), numa frase e em três números. Logo abaixo, de onde veio o dinheiro, para onde foi por categoria (com aviso quando uma passa bem do normal) e uma tabela mês a mês com a sobra média de um mês normal. Investimentos aparecem à parte, porque não são gasto.

## Como os números funcionam

- **Livre para gastar** é a renda esperada do mês menos contas e assinaturas do mês, menos o que você separa antes, menos o gasto do dia a dia até agora.
- **Gasto do dia a dia** usa os últimos 12 meses, com mais peso para os recentes (meia-vida de 6 meses). Meses muito fora da curva são aparados automaticamente.
- **Meses atípicos**: na **Projeção**, toque num mês (uma viagem, uma mudança) para tirá-lo da média. Toque de novo para marcá-lo como **atípico todo ano**: o que ele custou acima do normal vira um gasto anual naquele mês.
- **Cartões**: cada cartão com as suas faturas, pelo mês em que vencem: total, vencimento, se foi paga, gasto por categoria, lançamentos e parcelas que já estão nas próximas. Totais e datas vêm do banco (Open Finance). O banco só liga uma compra à fatura depois do vencimento, então na fatura aberta o Plutus deduz o fechamento pelas anteriores. Se o banco não mandar as faturas, o fechamento sai dos seus pagamentos (as compras de uma fatura somam exatamente o que você pagou por ela), e você pode corrigir os dias na própria página.
- **Projeção** roda centenas de futuros, cada um com seu caminho de CDI em torno do boletim Focus do Banco Central, inflação, retorno de ações se houver, ruído nos gastos e uma chance de alguns meses sem renda. O topo da página explica em linguagem simples quanto sobra num mês normal e na média do ano.
- **Por categoria**: em **Gastos → Para onde cada categoria vai**, cada categoria tem histórico e previsão para 6 meses (tendência robusta de Theil–Sen, amortecida, com faixa de 8 em 10 meses).
- **Meses sem salário**: entre um emprego e outro, use **Renda e fluxo → Fiquei sem salário**. O salário e os extras saem da projeção e do mês atual nesse período, os aportes param e o plano de investimentos passa a pedir liquidez diária. Rescisão, multa do FGTS e seguro-desemprego entram como eventos na **Projeção**.
- **Metas** mostram a chance de chegar ao valor na data. Cada movimento possível (cancelar uma assinatura, segurar uma categoria, cortar tarifas, investir dinheiro parado) é simulado e ranqueado pelo quanto aumenta essa chance. **Montar meu plano** escolhe o conjunto mais fácil que chega a 80%.
- **Renda passiva** é um tipo de meta: você diz quanto quer receber por mês, em dinheiro de hoje, e o Plutus calcula quanto precisa estar investido para viver só do rendimento acima da inflação (o que o Tesouro IPCA+ deve pagar depois do IR, entre 3,5% e 6% ao ano). A chance e a data são medidas em dinheiro de hoje.
- **Reembolsos**: quando alguém te manda um Pix de volta depois que você pagou por essa pessoa (a parte do aluguel, a parte da viagem), o Plutus conta como reembolso. O valor abate dos gastos em vez de inflar a renda. Vale para quem recebeu dinheiro seu nos seis meses anteriores; empresas e salário ficam de fora. Em **Transações**, o tipo **Reembolso** faz isso à mão.

## Investimentos: o plano

Em **Investimentos → Plano**, escolha o perfil de risco, o ano de nascimento, a idade para se aposentar e quantos meses de reserva quer. O Plutus monta:

- **Reserva de emergência** no pós-fixado (meses do custo essencial: contas mais 3/4 do dia a dia).
- **Carteira de longo prazo** em cinco classes: pós-fixado, IPCA+ e prefixados, fundos imobiliários, ações Brasil e ações globais. Os retornos esperados saem do boletim Focus (CDI, IPCA e dólar), já descontados IR e inflação, com metade de cada estimativa puxada para um prêmio igual por unidade de risco. A parte em risco segue a regra de Merton com o salário contado como capital humano (um CLT estável funciona como renda fixa), limitada pelo prazo até a aposentadoria e pelo perfil. A mistura vem de uma otimização de média e variância reamostrada (Michaud).
- **Passo a passo**: quanto tirar da conta corrente, onde pôr, como dividir a sobra de cada mês (sempre para a classe mais abaixo do alvo, para não precisar vender), PGBL de até 12% da renda tributável na declaração completa, comparação de LCI/LCA pelo valor líquido e regra de rebalanceamento por faixas.
- **Aportes do mês**: no dia em que o salário cai, a Visão geral mostra quanto investir e em quê. O valor é a sobra de um mês normal, ou o que você definir em **Mudar valor**. Cada classe se marca sozinha quando a aplicação aparece nas contas (CDB, Tesouro, ETF pelo nome), ou à mão. Se um mês ficar abaixo da metade do plano, o Plutus avisa no mês seguinte.
- **Aplicações programadas**: em **Investimentos → Carteira**, marque o dia e o valor de um investimento. O Plutus lembra você antes e no dia, conta com ele na projeção e o marca como feito quando a aplicação aparece nas contas. Ele não move dinheiro.
- **Simulação de 15 anos** com caudas gordas (Student-t), comparando a carteira sugerida com deixar tudo no pós-fixado e com não fazer nada, e a data provável da sua meta de patrimônio.

É planejamento com premissas explícitas, não recomendação individual de investimento.

## Análises

A página **Análises** mostra estatística feita só com o seu histórico: taxa de poupança com teste de tendência de Mann–Kendall, custo fixo sobre a renda, fôlego em meses, categorias que mudaram de patamar (segmentação ótima por change points), cobranças fora do padrão nos últimos 60 dias (escore robusto em escala log) e um teste da previsão de gastos mês a mês com intervalos conformais de 80%.

## MCP

O Plutus tem um servidor MCP (stdio) para agentes consultarem e ajustarem os dados. O `.mcp.json` na raiz já o registra para o Claude Code. Em outro cliente:

```json
{ "mcpServers": { "plutus-local": { "command": "bun", "args": ["src/mcp/server.ts"] } } }
```

### MCP remoto (app publicado)

O app publicado também responde MCP em `https://seu-dominio/mcp` (Streamable HTTP). O acesso é só por token: crie um em **Ajustes → Acesso por MCP**. O token aparece uma vez, só o hash fica guardado, cada um pode ser revogado, e tentativas erradas em sequência são bloqueadas por 10 minutos. No Claude Code:

```sh
claude mcp add --transport http plutus https://seu-dominio/mcp --header "Authorization: Bearer plutus_..."
```

Ferramentas: `get_summary`, `query_transactions`, `spending_by_category`, `list_card_bills`, `category_outlook`, `run_forecast`, `investment_plan`, `statistics`, `list_recurring`, `list_goals`, `list_payslips`, `month_history` e `run_command` (as mesmas ações da interface, como recategorizar ou criar metas). Valores em reais. O MCP local (stdio) abre o banco direto, sem senha, então só o rode na sua máquina. O app aberto atualiza sozinho quando o MCP grava algo.

## Docker e Dokploy

O `Dockerfile` gera uma imagem que roda como usuário sem privilégios, escuta na porta 4600 e guarda tudo em `/data`: o banco, o `seed.json` opcional e os holerites em `/data/deel`. `GET /api/health` responde para o healthcheck.

No Dokploy:

1. **Create Application**, fonte **GitHub** (este repositório, branch `main`), **Build Type: Dockerfile**, caminho `Dockerfile`.
2. **Environment**: `PLUGGY_CLIENT_ID`, `PLUGGY_SECRET` e `PUBLIC_ORIGIN=https://seu-dominio`. Opcional: `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`.
3. **Advanced → Volumes**: um volume nomeado (tipo *Volume*, não *Bind*) montado em `/data`, para o banco sobreviver aos deploys.
4. **Domains**: o seu domínio, **Container Port 4600**, HTTPS ligado com Let's Encrypt.
5. **Deploy**. Nos **Logs** aparece um código de configuração de 6 dígitos: abra o domínio, crie a senha mestra e digite o código.

Os holerites podem ser enviados pela página **Renda e fluxo**. Para assistentes, use o MCP remoto em `/mcp` com um token (veja acima).

## Turso

Defina `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` no `.env`. As migrações rodam ao iniciar. Sem eles, o Plutus usa `data/plutus.db`.

## Acessando pelo celular

O Plutus escuta em 127.0.0.1. Para abrir de outro aparelho, coloque-o atrás de HTTPS (Tailscale, Cloudflare Tunnel, um proxy reverso) e defina `HOST=0.0.0.0` e `PUBLIC_ORIGIN=https://seu-host`. Se ele estiver acessível antes de existir uma senha, imprime no console um código de configuração de uso único, para ninguém tomar a frente.

### Instalar como app

O Plutus é um PWA. No Android e no Chrome ou Edge do computador, use "Instalar app" no menu do navegador. No iPhone, abra no Safari e toque em Compartilhar → Adicionar à Tela de Início. Ele abre em tela cheia, com atalhos para Transações, Gastos, Metas e Investimentos.

O service worker (`assets/sw.js`) guarda só os arquivos estáticos com hash em `/assets/`. Páginas e `/api` sempre vão à rede, porque a página carrega seus dados depois de destravada. Nada financeiro fica no aparelho. Sem internet, aparece uma tela de "Sem conexão". Para mudar o ícone, edite `assets/icon.svg` e rode `bun scripts/icons.ts`.

## Atalhos

| Tecla | Faz |
| --- | --- |
| ⌘K / Ctrl K | Busca páginas, estabelecimentos e ações |
| 1 – 9, 0 | Vai para uma das dez primeiras páginas |
| / | Busca transações |
| H | Esconde ou mostra todos os valores |

## Verificações

```sh
bun run check   # formatação, lint, tipos, testes
```
