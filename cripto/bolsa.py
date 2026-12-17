"""Ações, fundos cotados (ETF) e matérias-primas, em euros, e o teste da estratégia de trading.

Preços: Yahoo Finance (grátis, não oficial, com cerca de 15 min de atraso), nas bolsas de Frankfurt, Lisboa e Milão.
Por já estarem em euros, o efeito do câmbio está incluído. Não há aqui forma de enviar ordens.
Estratégias testadas a 17/12/2026 em 10 anos (compra e venda no fecho seguinte), nas duas metades do histórico:
tendência (a da cripto), recuo numa subida (RSI de 2 dias) e rutura do máximo de 20 dias. Só a rutura passou, só em ações
e ETF, e só com custos até 0,2 % por ordem. O critério volta a ser verificado em cada análise (ver aprovada).
"""
import bisect
import datetime as dt
import math
import statistics as st
import urllib.parse
from itertools import accumulate

import criterios
import externo
import tendencia

# (sigla, classe, código no Yahoo, ISIN, nome, nota)
ATIVOS = [
    ('VWCE', 'etf', 'VWCE.DE', 'IE00BK5BQT80', 'Mundo inteiro (Vanguard All-World)', 'Milhares de empresas de todo o mundo num só fundo.'),
    ('EUNL', 'etf', 'EUNL.DE', 'IE00B4L5Y983', 'Países desenvolvidos (MSCI World)', 'Mais de mil empresas, a maior parte dos EUA.'),
    ('SXR8', 'etf', 'SXR8.DE', 'IE00B5BMR087', 'EUA, 500 maiores (S&P 500)', ''),
    ('SXRV', 'etf', 'SXRV.DE', 'IE00B53SZB19', 'Tecnologia EUA (Nasdaq 100)', 'Concentrado em poucas empresas grandes de tecnologia.'),
    ('EXSA', 'etf', 'EXSA.DE', 'DE0002635307', 'Europa, 600 empresas (STOXX 600)', 'Distribui dividendos, que pagam imposto quando os recebes.'),
    ('IS3N', 'etf', 'IS3N.DE', 'IE00BKM4GZ66', 'Países emergentes (MSCI EM)', ''),
    ('VVSM', 'etf', 'VVSM.DE', 'IE00BMC38736', 'Semicondutores (VanEck)', 'Um só setor: sobe e desce muito mais do que o mercado.'),
    ('EUNA', 'etf', 'EUNA.DE', 'IE00BDBRDM35', 'Obrigações do mundo', 'Dívida de países e empresas. Também pode perder, sobretudo quando os juros sobem.'),
    ('XEON', 'etf', 'XEON.DE', 'LU0290358497', 'Juros do euro (curto prazo)', 'Segue a taxa de juro diária do euro. Oscila muito pouco e rende pouco.'),
    ('OURO', 'materias', '4GLD.DE', 'DE000A0S9GB0', 'Ouro (Xetra-Gold)', 'Não paga juros nem dividendos: só ganhas se o preço subir.'),
    ('PRATA', 'materias', 'PHAG.MI', 'JE00B1VS3333', 'Prata (WisdomTree)', 'Costuma oscilar bastante mais do que o ouro.'),
    ('PLATINA', 'materias', 'PHPT.MI', 'JE00B1VS2W53', 'Platina (WisdomTree)', ''),
    ('COBRE', 'materias', 'COPA.MI', 'GB00B15KXQ89', 'Cobre (WisdomTree)', 'Usa contratos de futuros: o resultado pode ficar longe do preço do cobre.'),
    ('PETROLEO', 'materias', 'CRUD.MI', 'GB00B15KXV33', 'Petróleo (WisdomTree WTI)', 'Usa contratos de futuros: guardar muito tempo pode perder dinheiro mesmo que o petróleo não desça.'),
    ('NVDA', 'acoes', 'NVD.DE', 'US67066G1040', 'NVIDIA', ''),
    ('AAPL', 'acoes', 'APC.DE', 'US0378331005', 'Apple', ''),
    ('MSFT', 'acoes', 'MSF.DE', 'US5949181045', 'Microsoft', ''),
    ('AMZN', 'acoes', 'AMZ.DE', 'US0231351067', 'Amazon', ''),
    ('GOOGL', 'acoes', 'ABEA.DE', 'US02079K3059', 'Alphabet (Google)', ''),
    ('META', 'acoes', 'FB2A.DE', 'US30303M1027', 'Meta (Facebook)', ''),
    ('TSLA', 'acoes', 'TL0.DE', 'US88160R1014', 'Tesla', ''),
    ('AVGO', 'acoes', '1YD.DE', 'US11135F1012', 'Broadcom', ''),
    ('AMD', 'acoes', 'AMD.DE', 'US0079031078', 'AMD', ''),
    ('NFLX', 'acoes', 'NFC.DE', 'US64110L1061', 'Netflix', ''),
    ('PLTR', 'acoes', 'PTX.DE', 'US69608A1088', 'Palantir', ''),
    ('LLY', 'acoes', 'LLY.DE', 'US5324571083', 'Eli Lilly', ''),
    ('JPM', 'acoes', 'CMC.DE', 'US46625H1005', 'JPMorgan', ''),
    ('V', 'acoes', '3V64.DE', 'US92826C8394', 'Visa', ''),
    ('KO', 'acoes', 'CCC3.DE', 'US1912161007', 'Coca-Cola', ''),
    ('BRKB', 'acoes', 'BRYN.DE', 'US0846707026', 'Berkshire Hathaway', ''),
    ('ASML', 'acoes', 'ASME.DE', 'NL0010273215', 'ASML', ''),
    ('SAP', 'acoes', 'SAP.DE', 'DE0007164600', 'SAP', ''),
    ('SIE', 'acoes', 'SIE.DE', 'DE0007236101', 'Siemens', ''),
    ('ALV', 'acoes', 'ALV.DE', 'DE0008404005', 'Allianz', ''),
    ('LVMH', 'acoes', 'MOH.DE', 'FR0000121014', 'LVMH', ''),
    ('NOVO', 'acoes', 'NOV.DE', 'DK0062498333', 'Novo Nordisk', ''),
    ('AIR', 'acoes', 'AIR.DE', 'NL0000235190', 'Airbus', ''),
    ('RHM', 'acoes', 'RHM.DE', 'DE0007030009', 'Rheinmetall', ''),
    ('EDP', 'acoes', 'EDP.LS', 'PTEDP0AM0009', 'EDP', ''),
    ('EDPR', 'acoes', 'EDPR.LS', 'ES0127797019', 'EDP Renováveis', ''),
    ('GALP', 'acoes', 'GALP.LS', 'PTGAL0AM0009', 'Galp', ''),
    ('JMT', 'acoes', 'JMT.LS', 'PTJMT0AE0001', 'Jerónimo Martins', ''),
    ('BCP', 'acoes', 'BCP.LS', 'PTBCP0AM0015', 'BCP', ''),
]
NASDAQ = 'SXRV'             # o único gráfico com a estratégia mensal (ver mensal)
SEMANA = 5                 # dias de bolsa
CUSTO_BAIXO, CUSTO_ALTO = 0.002, 0.005  # por ordem, com execução pior do que o fecho incluída
SALTO = 0.35               # de um dia para o outro: pode ser um desdobramento de ações, não uma queda


def velas():
    """{código: [(dia, fecho)]}: 10 anos, só em euros. Se um pedido falhar, os outros contam na mesma."""
    out, codigos = {}, [a[2] for a in ATIVOS]
    for k in range(0, len(codigos), 12):
        q = urllib.parse.urlencode({'symbols': ','.join(codigos[k:k + 12]), 'range': '10y', 'interval': '1d'})
        try:
            dados = externo.obter_json('https://query1.finance.yahoo.com/v8/finance/spark?' + q)
        except (OSError, ValueError):
            continue
        for cod, d in dados.items():
            serie = {}
            for t, f in zip(d.get('timestamp') or [], d.get('close') or []):
                if f and f > 0:
                    serie[dt.datetime.fromtimestamp(t, dt.timezone.utc).date().isoformat()] = float(f)
            if len(serie) >= 260:
                out[cod] = limpar(sorted(serie.items()))
    return out


def limpar(serie):
    """A fonte tem trechos antigos errados (ex.: NVIDIA parada em 13,07 € até 2017, e depois 2,30 €). Deita fora o que está
    antes de um salto de mais de 50 % num dia. Se for recente, fica: pode ser verdade, e o utilizador tem de o ver."""
    for i in range(len(serie) - 260, 0, -1):
        if not 0.5 < serie[i][1] / serie[i - 1][1] < 1.5:
            return serie[i:]
    return serie


def risco(fechos):
    """Pela oscilação anual de todo o histórico, para não mudar de mês para mês."""
    ano = st.stdev(math.log(b / a) for a, b in zip(fechos, fechos[1:])) * math.sqrt(252)
    return 'baixo' if ano < 0.08 else 'medio' if ano < 0.22 else 'alto'


def rutura(fechos, i):
    """Compra: fecho acima do máximo dos 20 dias anteriores e da média de 200. Só usa dados até ao dia i."""
    return fechos[i] > max(fechos[i - 20:i]) and fechos[i] > criterios.media(fechos, i, 200)


def trading(v, fim, serve=True):
    """Sinal de entrada e de saída no último dia fechado. v: [(dia, fecho)]."""
    xs = [f for _, f in v]
    return {'sinal': serve and rutura(xs, fim), 'sair': xs[fim] < min(xs[fim - 10:fim]), 'maximo20': max(xs[fim - 20:fim]),
            'minimo10': min(xs[fim - 9:fim + 1]), 'dia': v[fim][0]}


def operacoes(fechos, ini, fim, custo, semana=SEMANA):
    """Resultado de cada operação da rutura entre ini e fim. Sinal num fecho, execução no fecho seguinte."""
    soma = [0.0, *accumulate(fechos)]
    ops, entrada, stop = [], None, 0.0
    for i in range(max(ini, 200), fim - 1):
        if entrada:
            if fechos[i] <= stop or fechos[i] < min(fechos[i - 10:i]):
                ops.append(fechos[i + 1] * (1 - custo) / (entrada * (1 + custo)) - 1)
                entrada = None
        elif fechos[i] > (soma[i + 1] - soma[i - 199]) / 200 and fechos[i] > max(fechos[i - 20:i]):
            entrada = fechos[i + 1]
            stop = entrada * (1 - criterios.queda_forte(fechos, i, semana))
    if entrada:
        ops.append(fechos[fim - 1] * (1 - custo) / (entrada * (1 + custo)) - 1)
    return ops


def mensal(v):
    """Estratégia do Nasdaq: uma decisão por mês. No último fecho de cada mês, dentro se estiver acima da média de 200 dias, fora se não.
    Escolhida a 17/12/2026 entre cinco, no índice desde 1985 e neste fundo em 10 anos. Perde para guardar sempre, mas com quedas menores no índice.
    Devolve o estado do último mês fechado e o teste do passado, com compra e venda no fecho seguinte."""
    xs, soma = [f for _, f in v], [0.0, *accumulate(f for _, f in v)]
    med = lambda i: (soma[i + 1] - soma[i - 199]) / 200
    fins = [i for i in range(200, len(v) - 1) if v[i][0][:7] != v[i + 1][0][:7]]
    if not fins:
        return None
    ops, entrada, valor, topo, pior, topo_g, pior_g = 0, None, 1.0, 1.0, 0.0, 0.0, 0.0
    for i in range(200, len(v)):
        agora = valor * xs[i] / entrada if entrada else valor
        topo, topo_g = max(topo, agora), max(topo_g, xs[i])
        pior, pior_g = min(pior, agora / topo - 1), min(pior_g, xs[i] / topo_g - 1)
        if i in fins and (xs[i] > med(i)) != bool(entrada):
            if entrada:
                valor *= xs[i + 1] * (1 - CUSTO_BAIXO) / (entrada * (1 + CUSTO_BAIXO))
                entrada, ops = None, ops + 1
            else:
                entrada = xs[i + 1]
    final, anos = valor * xs[-1] / entrada if entrada else valor, (dt.date.fromisoformat(v[-1][0]) - dt.date.fromisoformat(v[200][0])).days / 365.25
    u, ano = fins[-1], lambda x: x ** (1 / anos) - 1
    return {'dentro': xs[u] > med(u), 'dia': v[u][0], 'fecho': xs[u], 'media200': med(u), 'media200_agora': med(len(v) - 1), 'anos': round(anos, 1),
            'vendas': ops, 'por_ano': ano(final), 'pior': pior, 'guardar_por_ano': ano(xs[-1] / xs[200]), 'guardar_pior': pior_g}


def do_dia(ativos, janela=14):
    """O ativo com mais movimento para o custo que tem, e a prova no passado. ativos: [(par, custo ida e volta, [(dia, fecho)])], só dias fechados.
    Testado a 17/12/2026: o movimento de um dia prevê-se bem pelo dos anteriores, a direção não (nem pela subida de ontem, de 20 ou de 60 dias, nem pelo volume).
    Por isso devolve também quanto rendeu comprar todos os dias o escolhido: serve para não o confundir com um sinal de compra."""
    por_dia, hoje = {}, []
    for par, custo, v in ativos:
        r = [b / a - 1 for (_, a), (_, b) in zip(v, v[1:])]
        soma = [0.0, *accumulate(abs(x) for x in r)]
        mov = lambda i: (soma[i] - soma[i - janela]) / janela  # só com os dias antes de i
        for i in range(janela, len(r)):
            por_dia.setdefault(v[i + 1][0], []).append((mov(i) / custo, r[i], custo))
        if len(r) >= janela:
            hoje.append({'par': par, 'movimento': mov(len(r)), 'custo': custo})
    dias = [x for x in por_dia.values() if len(x) >= 5]
    if len(dias) < 200 or len(hoje) < 5:
        return None
    escolhas = [(max(x), st.median(abs(r) for _, r, _ in x)) for x in dias]
    return {'lista': sorted(hoje, key=lambda a: -a['movimento'] / a['custo'])[:3], 'entre': len(hoje), 'dias': len(dias),
            'mexeu_mais': sum(abs(e[1]) > m for e, m in escolhas) / len(dias), 'rendeu': sum(e[1] - e[2] for e, _ in escolhas) / len(dias),
            'ganhou': sum(e[1] > e[2] for e, _ in escolhas) / len(dias)}


def avaliar(series, semana=SEMANA):
    """A estratégia só dá sinais numa classe se, nas duas metades do histórico e já com custos baixos, a média por
    operação for positiva e a maioria dos ativos ganhar. Com menos de 5 ativos não há conclusão."""
    series = [s for s in series if len(s) >= 700]
    if not series:
        return None
    metades, medias, todas, caras, bate, ganha = [], [], [], [], 0, 0
    for m in (0, 1):
        ops, positivos = [], 0
        for s in series:
            meio = 200 + (len(s) - 200) // 2
            o = operacoes(s, *((200, meio) if m == 0 else (meio, len(s))), CUSTO_BAIXO, semana)
            ops += o
            positivos += math.prod(1 + x for x in o) > 1
        medias.append(sum(ops) / len(ops) if ops else None)
        metades.append(bool(ops) and sum(ops) > 0 and positivos * 2 > len(series))
    for s in series:
        o = operacoes(s, 200, len(s), CUSTO_BAIXO, semana)
        todas += o
        caras += operacoes(s, 200, len(s), CUSTO_ALTO, semana)
        final = math.prod(1 + x for x in o)
        ganha += final > 1
        bate += final > s[-1] / s[200]
    media = lambda xs: sum(xs) / len(xs) if xs else None
    return {'metades': medias, 'sem_3_melhores': media(sorted(todas)[:-3]), 'aprovada': all(metades) and len(series) >= 5, 'ativos': len(series), 'operacoes': len(todas), 'media': media(todas),
            'media_cara': media(caras), 'acerto': sum(x > 0 for x in todas) / len(todas) if todas else None,
            'ganham': ganha, 'batem_guardar': bate, 'anos': round(max(len(s) for s in series) / (semana * 52), 1)}


def mercados(agora, antes=()):
    """Mercados da bolsa no formato dos da cripto. Sem resposta para um ativo, mantém o que se sabia (com a data antiga)."""
    series, antes = velas(), {m['par']: m for m in antes}
    hoje, out, fechos = agora.date().isoformat(), [], {}
    for base, classe, cod, isin, nome, nota in ATIVOS:
        par, v = base + '.EUR', series.get(cod)
        if not v:
            if par in antes:
                out.append(antes[par])
            continue
        xs = [f for _, f in v]
        fim = len(xs) - (2 if v[-1][0] >= hoje else 1)  # último dia já fechado: o sinal não muda a meio da sessão
        var = xs[-1] / xs[-2] - 1
        avisos = [nota] if nota else []
        if abs(var) > SALTO:
            avisos.append('O preço mudou muito de um dia para o outro: pode ser um desdobramento de ações. Confirma na tua corretora antes de decidir.')
        janela, anos = xs[-64:], (dt.date.fromisoformat(v[-1][0]) - dt.date.fromisoformat(v[0][0])).days / 365.25
        topo = pior = 0.0
        for x in xs:
            topo = max(topo, x)
            pior = min(pior, x / topo - 1)
        fechos['fechos:' + par] = v[-criterios.HISTORICO:]
        out.append({
            'par': par, 'base': base, 'classe': classe, 'nome': nome, 'isin': isin, 'preco': xs[-1], 'var24h': var, 'dia': v[-1][0],
            'visto_em': agora.isoformat(timespec='seconds'), 'volume_24h_eur': None, 'spread': None, 'novo': False, 'liquido': True,
            'delisting': False, 'avisos': avisos, 'filtros': {'step': '0.0001', 'tick': '0.0001', 'min_qtd': '0', 'min_total': '1'},
            'analise': {
                'par': par, 'estado': 'sem', 'motivos': avisos, 'risco': (grau := risco(xs)),
                'queda': criterios.queda_forte(xs, fim, SEMANA), 'media50': criterios.media(xs, fim, 50), 'fecho': xs[fim],
                'pior7': min(janela[i + SEMANA] / janela[i] - 1 for i in range(len(janela) - SEMANA)),
                'guardar': {'anos': round(anos, 1), 'resultado': xs[-1] / xs[0] - 1, 'por_ano': (xs[-1] / xs[0]) ** (1 / anos) - 1, 'pior_queda': pior},
                'trading': trading(v, fim, grau != 'baixo' and abs(var) <= SALTO), **({'mensal': mensal(v)} if base == NASDAQ else {}),
                **({'tendencia': tendencia.ler([x for x in v if x[0] < hoje], 252)} if grau != 'baixo' and (classe == 'etf' or base == 'OURO') else {})}})
    # Os de risco baixo ficam de fora: mexem-se tão pouco que nunca cobrem a comissão.
    testes = {c: avaliar([[f for _, f in series[a[2]]] for a in ATIVOS if a[1] == c and a[2] in series and risco([f for _, f in series[a[2]]]) != 'baixo']) for c in ('acoes', 'etf', 'materias')}
    etf = [(b + '.EUR', CUSTO_BAIXO, [x for x in series[c] if x[0] < hoje]) for b, k, c, *_ in ATIVOS if k == 'etf' and c in series and risco([f for _, f in series[c]]) != 'baixo']
    testes['dia_etf'] = do_dia(etf)
    return out, fechos, testes


def aberta(agora):
    """Horas em que vale a pena pedir preços novos (as três bolsas, verão e inverno, com o atraso da fonte)."""
    return agora.weekday() < 5 and 7 <= agora.hour < 18


def contexto(lista):
    """Estado geral das bolsas, pelo fundo do mundo inteiro."""
    m = next((m for m in lista if m['base'] == 'EUNL'), None)
    o = next((m for m in lista if m['base'] == 'OURO'), None)
    return {'mundo': m and {'preco': m['preco'], 'var': m['var24h'], 'por_ano': m['analise']['guardar']['por_ano'], 'anos': m['analise']['guardar']['anos'],
                            'pior_queda': m['analise']['guardar']['pior_queda'], 'acima50': m['analise']['fecho'] > m['analise']['media50']},
            'ouro': o and {'preco': o['preco'], 'var': o['var24h'], 'por_ano': o['analise']['guardar']['por_ano'], 'anos': o['analise']['guardar']['anos']}}
