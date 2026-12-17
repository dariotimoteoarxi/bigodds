"""Critérios visíveis: o que cumpre, o que é para esperar e o que é para evitar.

Não prevê preços nem recomenda compras. Aplica regras fixas e iguais para todos os ativos,
mostra como a mesma regra se teria portado no passado, com custos, mesmo quando o resultado é mau.
"""
import math
import statistics as st
from concurrent.futures import ThreadPoolExecutor

import binance_publico as B

HISTORICO = 1000          # velas diárias (máximo por pedido)
ESTICADO = 1.10           # mais de 10 % acima da média de 20 dias = comprar depois da subida
DESLIZE = 0.001           # spread e execução pior do que o fecho, por operação


def media(xs, fim, n):
    """Média dos n valores que terminam no índice fim (inclusive)."""
    return sum(xs[fim - n + 1:fim + 1]) / n


def regras(fechos, btc, i, ib):
    """Regras de entrada só com dados até ao dia i (ib = o mesmo dia na série do BTC)."""
    p, mm20, mm50 = fechos[i], media(fechos, i, 20), media(fechos, i, 50)
    return [
        ('O mercado em geral está a subir', btc[ib] > media(btc, ib, 200)),
        ('O preço está acima do normal dos últimos 50 dias', p > mm50),
        ('A subida está a ganhar força', mm20 > mm50),
        ('Ainda não subiu demasiado depressa', p <= mm20 * ESTICADO),
    ]


def queda_forte(fechos, i, dias=7):
    """Queda de 2 desvios em 7 dias, pela volatilidade dos 30 dias anteriores."""
    rets = [math.log(fechos[k] / fechos[k - 1]) for k in range(i - 29, i + 1)]
    return 1 - math.exp(-2 * st.stdev(rets) * math.sqrt(dias))


def testar_no_passado(fechos, btc, comissao_pct):
    """Entra quando todas as regras se cumprem; sai abaixo da média de 50 dias ou no stop.
    O sinal usa o fecho do dia e a operação só acontece no fecho seguinte (sem ver o futuro)."""
    desvio = len(btc) - len(fechos)
    inicio = max(50, 200 - desvio)
    if len(fechos) - inicio < 120:
        return None
    custo = comissao_pct / 100 + DESLIZE
    valor, qtd, entrada, stop = 1.0, 0.0, 0.0, 0.0
    curva, operacoes = [], []
    for i in range(inicio, len(fechos) - 1):
        seguinte = fechos[i + 1]
        if qtd:
            if fechos[i] < media(fechos, i, 50) or fechos[i] <= stop:
                valor, qtd = qtd * seguinte * (1 - custo), 0.0
                operacoes.append(valor / entrada - 1)
        elif all(ok for _, ok in regras(fechos, btc, i, i + desvio)):
            entrada, qtd = valor, valor * (1 - custo) / seguinte
            stop = seguinte * (1 - queda_forte(fechos, i))
        curva.append(qtd * seguinte * (1 - custo) if qtd else valor)
    def pior(c):
        topo, m = c[0], 0.0
        for v in c:
            topo = max(topo, v)
            m = min(m, v / topo - 1)
        return m
    return {'dias': len(fechos) - 1 - inicio, 'operacoes': len(operacoes) + bool(qtd),
            'acerto': sum(o > 0 for o in operacoes) / len(operacoes) if operacoes else None,
            'resultado': curva[-1] - 1, 'pior_queda': pior(curva),
            'comprar_e_manter': fechos[-1] / fechos[inicio + 1] * (1 - custo) ** 2 - 1,
            'pior_queda_manter': pior(fechos[inicio + 1:])}


def analisar(mercados, comissao_pct):
    """Regras, queda forte e teste do passado por moeda. O montante depende do plano de cada um: ver core.js."""
    velas_btc, fonte = B.velas('BTCEUR', HISTORICO)

    def um(m):
        r = {'par': m['par'], 'estado': 'evitar', 'motivos': list(m['avisos'])}
        try:
            velas, _ = B.velas(m['par'], HISTORICO)
        except OSError:
            return {**r, 'motivos': r['motivos'] + ['Sem dados da Binance neste momento.']}
        # Mesmo último dia nas duas séries (perto da meia-noite uma pode já ter o dia novo).
        ultimo = min(velas[-1][0], velas_btc[-1][0]) if velas else ''
        fechos = [f for d, f in velas if d <= ultimo]
        btc = [f for d, f in velas_btc if d <= ultimo]
        if len(fechos) < 52:
            return {**r, 'motivos': r['motivos'] + ['Pouco histórico para avaliar.']}
        fim = len(fechos) - 2  # último dia já fechado, como no teste do passado: o sinal não muda a meio do dia
        janela = fechos[-90:]
        r |= {'queda': queda_forte(fechos, fim), 'media50': media(fechos, fim, 50), 'fecho': fechos[fim],
              'pior7': min(janela[i + 7] / janela[i] - 1 for i in range(len(janela) - 7))}
        if not m['liquido'] or m['delisting'] or m['memecoin'] or m['novo']:
            return r
        if len(fechos) < 200:
            return {**r, 'motivos': r['motivos'] + ['Menos de 200 dias de histórico: pouco para avaliar.']}
        lista = regras(fechos, btc, fim, len(btc) - 2)
        return {**r, 'estado': 'cumpre' if all(ok for _, ok in lista) else 'esperar',
                'regras': [{'texto': t, 'ok': ok} for t, ok in lista],
                'passado': testar_no_passado(fechos, btc, comissao_pct)}

    with ThreadPoolExecutor(8) as ex:
        out = list(ex.map(um, mercados))
    btc = [f for _, f in velas_btc]
    return {'ativos': out, 'mercado_a_subir': btc[-2] > media(btc, len(btc) - 2, 200), 'fonte': fonte}
