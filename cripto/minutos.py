"""A leitura do gráfico (tendencia.py) em velas de 5 minutos, 15 minutos e 1 hora, e um robô a fingir que a segue em 15 minutos.

Corre em todas as rondas (5 em 5 minutos de dia, 30 em 30 de noite). Só usa velas fechadas; o que o robô registou nunca é reescrito.
Testes a 17/12/2026. Cripto, 0,06 % por ordem: 5 min -70 % num ano (4 moedas, todas a perder); 15 min -43 % em 3 anos (8, todas a perder; sem custos
+24 %); 1 h +7 % em 3 anos (6 de 8 a ganhar, mas -4 % na segunda metade). ETF, 0,05 %: 5 e 15 min perdem nos 10 em 60 dias; 1 h ganha em 3 de 10.
O robô existe para o utilizador ver isto ao vivo, com os custos à parte. Não envia ordens nem usa a conta de ninguém.
"""
import datetime as dt
import json
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

import binance_publico as B
import bolsa
import externo
import tendencia

ESCALAS = {'5m': 300_000, '15m': 900_000, '1h': 3_600_000}
YAHOO = {'5m': ('5m', '1mo'), '15m': ('15m', '60d'), '1h': ('60m', '1y')}
VELAS, ATRASO_BOLSA, MOSTRAR = 1000, 1_200_000, 180  # a fonte da bolsa tem uns 15 min de atraso
ANO = 365 * 864e5
ESCALA_ROBO, INICIAL = '15m', 50.0
ROBO = {'BTCEUR': 0.0006, 'ETHEUR': 0.0006, 'SXRV.EUR': 0.0005, 'VWCE.EUR': 0.0005}  # custo por ordem; a banca divide-se em partes iguais


def da_cripto(par, escala, agora):
    ms = ESCALAS[escala]
    dados, _ = B.obter('/api/v3/klines', symbol=par, interval=escala, limit=VELAS)
    return [(k[0] + ms, float(k[4])) for k in dados if k[0] + ms <= agora]  # marca: a hora do fecho


def da_bolsa(codigos, escala, agora):
    intervalo, prazo = YAHOO[escala]
    q = urllib.parse.urlencode({'symbols': ','.join(codigos), 'range': prazo, 'interval': intervalo})
    out = {}
    for cod, d in externo.obter_json('https://query1.finance.yahoo.com/v8/finance/spark?' + q, 60).items():
        ms = ESCALAS[escala]
        out[cod] = [(t * 1000 + ms, float(f)) for t, f in zip(d.get('timestamp') or [], d.get('close') or [])
                    if f and f > 0 and t * 1000 % ms == 0 and t * 1000 + ms + ATRASO_BOLSA <= agora][-VELAS:]
    return out


def ano_em_velas(v):
    """Quantas velas tem um ano neste mercado: a bolsa fecha à noite e ao fim de semana."""
    return (len(v) - 1) / max(v[-1][0] - v[0][0], 1) * ANO


def atualizar(antes, series, agora):
    """Avança o robô com as velas novas de cada mercado. antes: o estado anterior, ou None na primeira vez (só conta daí em diante)."""
    e = json.loads(json.dumps(antes)) if antes else {'desde': agora, 'inicial': INICIAL, 'vendas': 0, 'ganhas': 0, 'ordens': 0, 'custos': 0.0, 'ops': [], 'contas': {}}
    for par, custo in ROBO.items():
        v = series.get(par) or []
        if len(v) < max(tendencia.PRAZOS) + 40:
            continue
        c = e['contas'].setdefault(par, {'valor': INICIAL / len(ROBO), 'parte': 0.0, 'visto': v[-1][0], 'preco': v[-1][1], 'abriu': None, 'base': None})
        pesos = tendencia.pesos([f for _, f in v], ano_em_velas(v))
        for (quando, preco), peso in zip(v[-len(pesos):], pesos):
            if quando <= c['visto']:
                continue
            c['valor'] *= 1 + c['parte'] * (preco / c['preco'] - 1)
            c['visto'], c['preco'] = quando, preco
            if abs(peso - c['parte']) <= 0.1 and not (peso == 0 and c['parte'] > 0):
                continue
            if not c['parte']:
                c['abriu'], c['base'] = quando, c['valor']
            pago = abs(peso - c['parte']) * c['valor'] * custo
            c['valor'] -= pago
            c['parte'] = peso
            e['custos'] += pago
            e['ordens'] += 1
            if not peso:
                ganho = c['valor'] - c['base']
                e['vendas'] += 1
                e['ganhas'] += ganho > 0
                e['ops'].append({'par': par, 'abriu': c['abriu'], 'fechou': quando, 'resultado': ganho})
                c['abriu'] = c['base'] = None
    e['ops'] = sorted(e['ops'], key=lambda o: o['fechou'])[-30:]
    e['banca'] = INICIAL - sum(INICIAL / len(ROBO) for _ in e['contas']) + sum(c['valor'] for c in e['contas'].values())
    e['visto'] = max((c['visto'] for c in e['contas'].values()), default=agora)
    return e


def recolher(pares, robo_antes, agora):
    """{'min:PAR': {escala: leitura}, 'robo_min': estado}. Uma fonte em baixo só deixa esse mercado como estava."""
    codigos, series, falhas = {a[0] + '.EUR': a[2] for a in bolsa.ATIVOS}, {}, []
    etf = {codigos[p]: p for p in pares if p in codigos}

    def pedir(par, escala):
        try:
            if par:
                series[par, escala] = da_cripto(par, escala, agora)
            else:
                series.update({(etf[c], escala): v for c, v in da_bolsa(list(etf), escala, agora).items() if c in etf})
        except (OSError, ValueError) as erro:
            falhas.append(f'{par or "bolsa"} {escala}: {type(erro).__name__}')
    with ThreadPoolExecutor(6) as fila:
        for escala in ESCALAS:
            for par in [p for p in pares if '.' not in p] + ([None] if etf else []):
                fila.submit(pedir, par, escala)
    out = {}
    for par in pares:
        leituras = {}
        for escala in ESCALAS:
            v = series.get((par, escala)) or []
            if len(v) > 1 and (x := tendencia.ler(v, ano_em_velas(v))):
                leituras[escala] = {**x, 'serie': v[-MOSTRAR:]}
        if len(leituras) == len(ESCALAS):
            out['min:' + par] = leituras
    out['robo_min'] = atualizar(robo_antes, {p: series.get((p, ESCALA_ROBO)) for p in ROBO}, agora)
    return out, falhas


if __name__ == '__main__':
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cloud'))
    from cf import CF
    cf = CF()
    ha = {x['chave']: json.loads(x['valor']) for x in cf.query("select chave, valor from cripto_analise where chave in ('base', 'robo_min')")}
    pares = [m['par'] for m in ha['base']['mercados'] if m['analise'].get('tendencia')]
    tudo, falhas = recolher(pares, ha.get('robo_min'), int(time.time() * 1000))
    linhas = [(k, json.dumps(v, ensure_ascii=False, separators=(',', ':'))) for k, v in tudo.items()]
    cf.query('insert or replace into cripto_analise(chave, valor) values ' + ','.join(['(?,?)'] * len(linhas)), [x for l in linhas for x in l])
    e = tudo['robo_min']
    print(f"leitura em minutos: {len(linhas) - 1} de {len(pares)} gráficos, sem resposta: {falhas}; robô a fingir: {e['banca']:.2f} €, {e['ordens']} ordens, {e['vendas']} vendas, "
          f"custos {e['custos']:.2f} €, velas até {dt.datetime.fromtimestamp(e['visto'] / 1000, dt.timezone.utc):%d/%m %H:%M} UTC")
