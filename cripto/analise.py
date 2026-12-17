"""Oportunidades para analisar: factos sobre os dados (movimento, tendência, oscilação), não ordens de compra."""
import math
import statistics as st
from concurrent.futures import ThreadPoolExecutor

import binance_publico as B


def pct(x):
    return f'{x * 100:+.1f} %'.replace('.', ',')


def indicadores(fechos):
    rets = [math.log(b / a) for a, b in zip(fechos, fechos[1:])]
    mm = lambda n, fim=len(fechos): sum(fechos[fim - n:fim]) / n
    preco = fechos[-1]
    return {
        'preco': preco,
        'mm20': mm(20), 'mm50': mm(50),
        'mm20_ha_3d': mm(20, len(fechos) - 3), 'preco_ha_3d': fechos[-4],
        'var7': preco / fechos[-8] - 1, 'var30': preco / fechos[-31] - 1,
        'vol30': st.stdev(rets[-30:]), 'vol90': st.stdev(rets),
        'min90': min(fechos), 'max90': max(fechos),
        'pior7': min(fechos[i + 7] / fechos[i] - 1 for i in range(len(fechos) - 7)),
    }


def ler_sinais(ind, var24h):
    sinais, riscos = [], []
    if abs(var24h) >= 0.05:
        sinais.append(f'Movimento de {pct(var24h)} nas últimas 24 h.')
    antes = ind['preco_ha_3d'] > ind['mm20_ha_3d']
    agora = ind['preco'] > ind['mm20']
    if antes != agora:
        sinais.append(f'O preço passou para {"cima" if agora else "baixo"} do preço médio dos últimos 20 dias há pouco tempo.')
    if ind['vol30'] > 1.3 * ind['vol90']:
        sinais.append('Está a oscilar mais do que nos últimos 3 meses.')
        riscos.append('Pode subir ou cair mais depressa do que o habitual.')
    if ind['preco'] <= ind['min90'] * 1.05:
        sinais.append('Perto do mínimo de 90 dias.')
        riscos.append('Um preço baixo pode continuar a descer: não é por si só uma oportunidade.')
    if ind['preco'] >= ind['max90'] * 0.95:
        sinais.append('Perto do máximo de 90 dias.')
        riscos.append('Comprar depois de uma subida forte aumenta o risco de apanhar a queda a seguir.')
    if ind['preco'] > ind['mm20'] > ind['mm50']:
        tendencia = 'a subir (acima do preço médio de 20 e 50 dias)'
    elif ind['preco'] < ind['mm20'] < ind['mm50']:
        tendencia = 'a descer (abaixo do preço médio de 20 e 50 dias)'
        riscos.append('O preço tem vindo a descer há semanas.')
    else:
        tendencia = 'sem direção clara'
    riscos.append(f'Num dia normal sobe ou desce cerca de {pct(ind["vol30"])[1:]}.')
    riscos.append(f'Pior queda em 7 dias nos últimos 90 dias: {pct(ind["pior7"])}.')
    return tendencia, sinais, riscos


def oportunidades(mercados):
    """Mercados de cripto líquidos e sem delisting, com sinais, riscos e força face ao BTC."""
    elegiveis = [m for m in mercados if m['liquido'] and not m['delisting']]

    def um(m):
        try:
            fechos, f_k = B.velas_diarias(m['par'])
        except OSError:
            return None
        if len(fechos) < 60:
            return None  # sem histórico suficiente para médias de 50 dias: fica só na lista de mercados
        ind = indicadores(fechos)
        tendencia, sinais, riscos = ler_sinais(ind, m['var24h'])
        return {'par': m['par'], 'cripto': m['base'], 'preco': ind['preco'], 'var24h': m['var24h'],
                'var7': ind['var7'], 'var30': ind['var30'], 'tendencia': tendencia,
                'sinais': sinais, 'riscos': m['avisos'] + riscos,
                'dados': {'mm20': ind['mm20'], 'mm50': ind['mm50'], 'min90': ind['min90'], 'max90': ind['max90'],
                          'vol30_diaria': ind['vol30'], 'volume_24h_eur': m['volume_24h_eur'], 'spread': m['spread']},
                'fontes': [f_k]}

    with ThreadPoolExecutor(8) as ex:
        out = [o for o in ex.map(um, elegiveis) if o]
    btc = next((o for o in out if o['par'] == 'BTCEUR'), None)
    for o in out:
        if btc and o is not btc:
            o['dados']['forca_vs_btc'] = o['var30'] - btc['var30']
            if abs(o['dados']['forca_vs_btc']) >= 0.15:
                o['sinais'].append(f'{"Mais forte" if o["dados"]["forca_vs_btc"] > 0 else "Mais fraco"} do que o BTC '
                                   f'em 30 dias ({pct(o["dados"]["forca_vs_btc"])[:-2]} pontos percentuais).')
    out.sort(key=lambda o: (-len(o['sinais']), -o['dados']['volume_24h_eur']))
    return out
