# Crypto Mentor

App de apoio a investir com pouco dinheiro (até 100 €) em cripto, ações, fundos (ETF), ouro e outras matérias-primas.
Analisa, simula, regista e tem uma conta de treino com dinheiro a fingir. **Nunca compra nem vende.**
Vive ao lado do Bigodds: mesma base de dados (tabelas `cripto_*`) e mesmas contas
(`BIGODDS_UTILIZADORES`), mas com endereço próprio, para se instalarem as duas no telemóvel. Não precisa de nenhum PC ligado.

## Como corre

- **GitHub Actions** (`bigodds.yml`, análise completa, de 30 em 30 min): `sync.py` analisa o mercado e publica na D1
  (não na KV: o plano grátis só dá 1000 escritas por dia e o Bigodds precisa delas).
- **Cloudflare Pages** (`core.js`): guarda o plano de cada pessoa na D1, lê os preços do momento na MEXC e faz as contas. `/api/saude` diz se está a funcionar.
- **MEXC** (desde 17/12/2026, porque é lá que está a conta): preços, moedas disponíveis e custos. Usa o par em euros; se não houver,
  o par em USDT com a troca de euros já incluída (`mercado.na_mexc()` e `naMexc()`). Pede sempre todos os pares, para não revelar
  quais tens. Se falhar, a app usa os preços da última análise e avisa. O histórico para as regras vem da Binance, por ser mais longo.
- **Avisos**: `avisar.mjs` corre em cada execução do `bigodds.yml` (de 5 em 5 min; fora das 10h–22h UTC em modo `cripto`, em que o Bigodds não corre) e envia
  pelo ntfy.sh. Quem já recebe os avisos do Bigodds recebe-os no mesmo canal. De noite só segue o que é urgente.
- **Publicar**: qualquer alteração em `cripto/` no ramo `main` corre os testes e publica (`cripto.yml`).

| Ficheiro | Papel |
|---|---|
| `core.js` | Limites, registos, posições (FIFO, como no IRS), risco, simulação, avisos e exportações |
| `criterios.py` | As 4 regras do ecrã Hoje e o teste delas no passado |
| `analise.py`, `mercado.py`, `noticias.py` | Sinais, moedas em EUR com avisos, notícias e saídas anunciadas pela Binance |
| `bolsa.py` | 43 ativos da bolsa em euros (Yahoo Finance, com atraso), risco e teste da estratégia de trading |
| `binance_publico.py`, `externo.py` | Só leitura, só os endereços da lista |
| `web/` | Interface |

## Testar no PC

```
node cripto/test-core.mjs
cd cripto && python3 -m unittest test_analise
python3 cripto/sync.py --ficheiro && node cripto/ensaio.mjs    # app completa em http://localhost:8913, nada fica guardado
```

## Estado dos modos

| Modo | Estado |
|---|---|
| Manual assistido | **Implementado e único ativo.** Não envia ordens. |
| Semiautomático | Previsto. Não existe nem pode ser ativado. |
| Automático | Previsto. Não existe nem pode ser ativado; ficará desativado por defeito. |

## Como os modos futuros encaixam sem mexer no que existe

O fluxo é sempre o mesmo e cada modo só substitui quem decide o último passo:

```
dados públicos → análise → simulação (= proposta) → verificarLimites() → [execução] → registo
```

- **A simulação já é a proposta.** `simular()` devolve os campos que o modo semiautomático exige:
  par, tipo, quantidade, preço estimado, custos (comissões e spread), exposição total, risco
  (stop, cenários, alertas), justificação e condições de invalidação.
- **Os limites já são a barreira.** `verificarLimites()` é a verificação que qualquer execução
  terá de passar *no momento do envio*: máximo por operação, exposição máxima, capital disponível,
  perda mensal e número de operações por semana. O teto de 100 € é uma constante no código.
- **A execução não existe.** Não há código que envie ordens. Quando existir, terá um só ponto de entrada e só
  aceitará ordens Spot.

### Semiautomático: o que falta construir

1. Escolher uma plataforma com licença na UE (a 17/12/2026 a Binance funciona em Portugal, mas sem essa licença). Chave API só com permissão Spot, **sem levantamentos**, com restrição de IP, guardada
   fora do código, num módulo separado do público.
2. Confirmação individual: cada proposta recebe um código de uso único ligado ao *hash* do seu
   conteúdo, que expira em poucos minutos. Mudar qualquer campo invalida o código. Não existe
   confirmação em lote nem «confirmar as próximas».
3. Antes de enviar: obter de novo o preço, repetir `verificarLimites()` e recusar se o preço se
   tiver afastado da proposta.
4. Identificador único de ordem derivado da proposta, para que um reenvio não duplique a ordem.

### Automático: o que tem de existir antes de ser disponibilizado

Estratégias documentadas, backtesting com custos reais e testes em ambiente simulado antes de dinheiro real; limites de
exposição, de perda e de número diário de operações; monitorização de falhas; proteção contra ordens a dobrar; registo
completo; paragem de emergência verificada antes de cada ordem; desativação imediata; autorização expressa registada.
Mesmo implementado, o modo começa desativado.

### Proibido em todas as fases atuais

Margem, futuros, alavancagem e tokens alavancados (`…UP`, `…DOWN`, `…BULL`, `…BEAR`).
Da Binance só se usa `data-api.binance.vision`, que não aceita ordens. Da MEXC só `exchangeInfo` e `bookTicker`, sem chave nenhuma.

## Trading e bolsa

- Código com ponto (`NVDA.EUR`) é da bolsa; sem ponto (`BTCEUR`) é cripto. A comissão da bolsa é um valor fixo por ordem.
- Só há uma estratégia: compra quando o fecho passa o máximo de 20 dias acima da média de 200; sai no mínimo de 10 dias ou no
  preço de saída. `bolsa.avaliar()` repete o teste em cada análise. Uma classe só dá sinais se ganhar nas duas metades do histórico.
- **O melhor do dia** (`bolsa.do_dia()`): o ativo com mais movimento nos últimos 14 dias para o custo que tem. A prova é refeita em cada análise.
  Não prevê a direção: nenhuma das formas de escolher testadas a 17/12/2026 (subida de ontem, de 20 ou 60 dias, volume, viragem) ganhou de forma estável com custos.
- **Nasdaq, um só gráfico** (`bolsa.mensal()`): no último fecho de cada mês, dentro se estiver acima da média de 200 dias, fora se não. O robô `#robo nasdaq` segue-a
  com 50 € a fingir, sem preço de saída, como no teste. Os números dos testes rejeitados no ecrã são de 17/12/2026 e não são recalculados.
- **Leitura do gráfico** (`tendencia.py`): nove prazos, de 5 a 360 dias. Diz se há subida, a que preço entra e a que preço sai, uma vez por dia e só com dias fechados.
  Vai em `base`, no campo `analise.tendencia` de cada cripto, ETF e ouro; a app mostra-a em Trading. O robô «Leitura do gráfico» segue-a em BTC, ETH, ETF do Nasdaq e ETF do mundo, com 50 € a fingir.
- **Dinheiro real** (`REAL` em `core.js`): no máximo 10 € ao todo, na leitura diária de 8 moedas (as mais fortes primeiro). A app calcula a ordem pelo que está registado em Plano, mostra-a em Trading e avisa no telemóvel.
  Nunca a envia: quem a põe na MEXC é sempre a pessoa.
- **Leitura em minutos** (`minutos.py`): a mesma regra em velas de 1 hora, 15 e 5 minutos, em todas as rondas do `bigodds.yml`. Grava `min:PAR` e `robo_min` em `cripto_analise`.
  Nos testes perde em 5 e 15 minutos por causa dos custos; o robô de 15 minutos, a fingir, mostra-o ao vivo. O que regista nunca é reescrito.
- **Robô TCT** (`tct.py`): o modelo TCT no Nasdaq (futuros NQ, velas de 5 minutos, a subir e a descer), com 50 € a fingir e 0,5 % por operação. Corre dentro da análise,
  só com velas fechadas, e guarda o estado em `cripto_analise`, chave `tct`. O que regista nunca é reescrito. Pode atrasar 30 minutos a mostrar, sem mudar o resultado.
- **Testadas e rejeitadas a 17/12/2026**: modelo TCT (três toques e quebra de estrutura) em cripto e compra de moedas novas. Resumo no ecrã Trading.
- **Robôs** (`robo()` em `core.js`, chamado por `avisar.mjs` em cada ronda): compram e vendem sozinhos com 50 € a fingir cada um, a arriscar 0,5 % (0,25 €) por operação, um em ações
  e fundos, outro em cripto (experiência, porque ali a estratégia reprovou). Pagam os preços reais de compra e venda da MEXC. Não há ligação a nenhuma plataforma.
  É a fase de «ambiente simulado» do modo automático, que continua por implementar e desativado. Critério mínimo, fixado a 17/12/2026, antes
  de se discutir dinheiro real: 3 meses, 30 vendas e resultado positivo.
- A conta de treino é outro dono na mesma tabela (`<nome> #treino`): nunca entra no plano, no diário nem no IRS. Os robôs usam `#robo bolsa`, `#robo cripto` e `#robo nasdaq`.

## Limitações

- Os preços da bolsa vêm de uma fonte não oficial, com cerca de 15 minutos de atraso, que pode deixar de responder. Se
  passarem 12 horas sem dados novos, a app deixa de mostrar sinais e montantes desses ativos.
- A estratégia de trading foi escolhida entre três, com empresas que hoje são grandes: o passado parece melhor do que foi.
- Dividendos e câmbio da corretora não entram nas contas.

- As regras não preveem o preço. Nos testes do passado perderam dinheiro na maioria das moedas, embora quase sempre menos
  do que comprar e guardar.
- O preço de saída é um aviso dentro da app: não vende por ti. O aviso no telemóvel pode atrasar 5 a 30 minutos ou falhar: define também a ordem na plataforma.
- Na cripto, só moedas com par em EUR na Binance (histórico) e que se comprem na MEXC. Uma moeda sem preço conta pelo que custou, com aviso.
- Se a análise parar mais de 12 horas, a app avisa e deixa de dar veredictos.
- O teste do passado usa 0,2 % de custo por ordem; as outras contas usam a comissão que cada pessoa definir.
- Os impostos são uma estimativa com a regra geral; anexos e prazos não foram confirmados em fonte oficial.
