"""Leitura do gráfico diário: há tendência de subida, a que preço entrar e a que preço sair.

Nove prazos ao mesmo tempo (5 a 360 dias). Cada um entra quando o fecho passa o máximo dos seus dias anteriores e sai quando o fecho cai abaixo
do meio do intervalo entre o máximo e o mínimo, um preço de saída que só sobe. Quantos mais prazos dentro, mais se põe; quanto mais o preço oscila, menos.
Só compras, sem alavancagem. Adaptado de Zarattini, Pagani e Barbon, «Catching Crypto Trends» (2025); prazos escolhidos antes de testar.
Teste a 17/12/2026, 0,2 % por ordem, desde 2018 ou desde que a moeda existe: ganhou nas 10 moedas (BTC, ETH, BNB, XRP, ADA, LTC, LINK, TRX, DOGE, SOL),
em 8 nas duas metades. BTC e ETH a meias: +13,8 % por ano, pior queda 17 %; guardar: +26,8 % e 76 %. Em 2026 perdeu cerca de 2 %.
ETF (9 e o ouro, 0,05 % por ordem, até 8,6 anos): ganhou em 9 de 10, +51 % em média; guardar +154 %. Em minutos perde: ver minutos.py.
Fundos americanos em dólares, com dividendos, a 18/12/2026 (SPY 32 anos, QQQ 26, GLD e IAU 20), por ano, regra contra guardar:
com 0,05 % por ordem +4,4 a +5,3 % contra +8,5 a +10,9 %; com o custo medido nos tokens da MEXC (0,4 a 1,2 % por ordem) entre -6,1 e +0,6 %.
A regra só cortou as quedas (17 a 25 % contra 45 a 80 %) quando a ordem era barata. Por isso a app não dá ordens nos tokens de fundos.
"""
import math
import statistics as st

PRAZOS = (5, 10, 20, 30, 60, 90, 150, 250, 360)
OSCILACAO_ALVO, DIAS_OSCILACAO = 0.25, 90


def _forcas(xs):
    """Prazos dentro no fecho de cada vela (da 360.ª em diante), e os preços de saída dos que estão dentro no fim."""
    saida, forcas = {}, []  # saida: {prazo: preço de saída} dos que estão dentro
    for i in range(max(PRAZOS), len(xs)):
        for p in PRAZOS:
            alto, baixo = max(xs[i - p:i]), min(xs[i - p:i])
            if p in saida:
                saida[p] = max(saida[p], (alto + baixo) / 2)
                if xs[i] < saida[p]:
                    del saida[p]
            elif xs[i] > alto:
                saida[p] = (alto + baixo) / 2
        forcas.append(len(saida))
    return forcas, saida


def _oscila(xs, ano):
    return st.stdev(math.log(b / a) for a, b in zip(xs[-DIAS_OSCILACAO - 1:], xs[-DIAS_OSCILACAO:])) * math.sqrt(ano)


def _peso(forca, oscila):
    return forca / len(PRAZOS) * min(1, OSCILACAO_ALVO / max(oscila, 1e-9))


def pesos(xs, ano=365):
    """A parte do dinheiro que a regra põe, no fecho de cada vela da 360.ª em diante."""
    return [f and _peso(f, _oscila(xs[:i + 1], ano)) for i, f in enumerate(_forcas(xs)[0], max(PRAZOS))]


def ler(v, ano=365):
    """v: [(dia, fecho)], só velas fechadas; ano: quantas há num ano. Devolve None se o histórico for curto."""
    xs = [f for _, f in v]
    if len(xs) < max(PRAZOS) + 40:
        return None
    forcas, saida = _forcas(xs)
    meio = lambda p: (max(xs[-p:]) + min(xs[-p:])) / 2
    sair = [max(s, meio(p)) for p, s in saida.items()]             # os níveis que contam no próximo fecho
    entrar = [max(xs[-p:]) for p in PRAZOS if p not in saida]
    oscila = _oscila(xs, ano)
    dias = [d for d, _ in v][max(PRAZOS):]
    return {'dia': v[-1][0], 'fecho': xs[-1], 'forca': forcas[-1], 'prazos': len(PRAZOS), 'peso': _peso(forcas[-1], oscila),
            'oscila': oscila, 'entrar': min(entrar) if entrar else None, 'sair': max(sair) if sair else None, 'sair_tudo': min(sair) if sair else None,
            'mudou': forcas[-1] - forcas[-2],
            'sinais': [{'dia': d, 'de': a, 'para': b} for d, a, b in zip(dias[1:], forcas, forcas[1:]) if a != b and (a == 0 or b == 0)][-12:]}
