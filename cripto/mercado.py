"""Contexto global do mercado e todos os mercados Spot em EUR da Binance (incluindo os novos)."""
import datetime as dt
from concurrent.futures import ThreadPoolExecutor

import binance_publico as B
import externo

ESTAVEIS = {'EURA', 'EURI', 'AEUR', 'USDC', 'USDT', 'FDUSD', 'TUSD', 'DAI', 'USDP', 'RLUSD', 'USD1', 'BFUSD', 'XUSD', 'EUR'}
# shortcut: lista fixa de memecoins conhecidas; rever quando surgirem novas com volume relevante.
MEMECOINS = {'DOGE', 'SHIB', 'PEPE', 'BONK', 'WIF', 'FLOKI', 'BOME', 'NEIRO', 'PNUT', 'TRUMP', 'MEME', 'ACT', 'TURBO',
             'PEOPLE', 'PENGU', 'MOODENG', 'GOAT', 'POPCAT', '1000SATS', 'BABYDOGE', 'DOGS'}
VOLUME_MINIMO = 25_000  # € em 24 h; os pares EUR da Binance são finos: abaixo disto o spread e o risco de não vender sobem
DIAS_NOVO = 120
FNG_PT = {'Extreme Fear': 'Medo extremo', 'Fear': 'Medo', 'Neutral': 'Neutro', 'Greed': 'Ganância',
          'Extreme Greed': 'Ganância extrema'}


def _fonte(nome):
    return {'fonte': nome, 'obtido_em': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')}


def contexto():
    """Estado geral: capitalização, dominância do BTC, sentimento e tendência de fundo do BTC."""
    out, falhas, fontes = {}, [], []
    try:
        g = externo.obter_json('https://api.coingecko.com/api/v3/global')['data']
        out['global'] = {'capitalizacao_eur': g['total_market_cap']['eur'],
                         'var24h': g['market_cap_change_percentage_24h_usd'] / 100,
                         'dominancia_btc': g['market_cap_percentage']['btc'] / 100,
                         'dominancia_eth': g['market_cap_percentage']['eth'] / 100}
        fontes.append(_fonte('CoinGecko (/api/v3/global)'))
    except Exception as e:
        falhas.append(f'CoinGecko: {type(e).__name__}')
    try:
        f = externo.obter_json('https://api.alternative.me/fng/?limit=30')['data']
        hoje = int(f[0]['value'])
        out['sentimento'] = {
            'valor': hoje, 'classe': FNG_PT.get(f[0]['value_classification'], f[0]['value_classification']),
            'media7': sum(int(x['value']) for x in f[:7]) / 7,
            'serie30': [int(x['value']) for x in reversed(f)],
            'leitura': ('Medo extremo: o mercado está a vender com emoção. Historicamente estes períodos trouxeram '
                        'tanto quedas adicionais como bons pontos de entrada; não é sinal de compra por si.' if hoje <= 20 else
                        'Ganância extrema: euforia. É quando mais gente compra caro; reforça a disciplina nos limites.'
                        if hoje >= 80 else 'Sentimento sem extremos.'),
        }
        fontes.append(_fonte('Alternative.me (índice de medo e ganância)'))
    except Exception as e:
        falhas.append(f'Alternative.me: {type(e).__name__}')
    try:
        fechos, fb = B.velas_diarias('BTCEUR', 365)
        preco, mm200, mm50 = fechos[-1], sum(fechos[-200:]) / 200, sum(fechos[-50:]) / 50
        maximo = max(fechos)
        out['btc'] = {'preco': preco, 'mm200': mm200, 'mm50': mm50, 'maximo_1a': maximo,
                      'queda_do_maximo': preco / maximo - 1,
                      'regime': ('subida prolongada (acima da média de 200 dias)' if preco > mm200
                                 else 'queda prolongada (abaixo da média de 200 dias)'),
                      'leitura': ('Em quedas prolongadas, a maioria das altcoins cai mais do que o BTC. '
                                  'Montantes menores e mais paciência.' if preco < mm200 else
                                  'Mesmo em subidas prolongadas há quedas fortes: define sempre a que preço sais.')}
        fontes.append(fb)
    except Exception as e:
        falhas.append(f'Binance BTCEUR: {type(e).__name__}')
    return {**out, 'falhas': falhas, 'fontes': fontes}


def mercados_eur(delist_ativos=frozenset(), delist_pares=frozenset()):
    """Todos os pares Spot em EUR a negociar, com liquidez, idade, categoria e avisos de risco."""
    t24, f_t = B.ticker_24h_todos()
    candidatos = [s for s, d in t24.items() if s.endswith('EUR') and float(d['quoteVolume']) > 0]
    pares, f_p = B.pares_spot(candidatos)
    with ThreadPoolExecutor(8) as ex:
        idades = dict(zip(pares, ex.map(lambda s: _seguro(B.primeiro_dia, s), pares)))
    hoje = dt.date.today()
    out = []
    for s, info in pares.items():
        base, d = info['base'], t24[s]
        if base in ESTAVEIS:
            continue
        bid, ask, vol = float(d['bidPrice']), float(d['askPrice']), float(d['quoteVolume'])
        spread = (ask - bid) / ((ask + bid) / 2) if bid and ask else None
        inicio = idades.get(s)
        dias = (hoje - inicio).days if inicio else None
        avisos = []
        if base in delist_ativos or s in delist_pares:
            avisos.append('A Binance anunciou a saída deste ativo ou par: não abrir posições, rever as existentes.')
        if base in MEMECOINS:
            avisos.append('Memecoin: preço movido por moda e redes sociais, sem fundamentos; risco extremo.')
        if vol < VOLUME_MINIMO:
            avisos.append('Pouca gente a comprar e vender em euros: podes não conseguir vender ao preço que vês.')
        if spread and spread > 0.005:
            avisos.append(f'Grande diferença entre o preço de compra e o de venda ({spread * 100:.2f} %): é um custo escondido.'.replace('.', ',', 1))
        if dias is not None and dias <= DIAS_NOVO:
            avisos.append(f'Mercado novo ({dias} dias): pouco histórico e oscilações muito fortes.')
        out.append({'par': s, 'base': base, 'classe': 'cripto', 'preco': float(d['lastPrice']), 'var24h': float(d['priceChangePercent']) / 100,
                    'volume_24h_eur': vol, 'spread': spread, 'inicio': inicio.isoformat() if inicio else None,
                    'dias': dias, 'novo': dias is not None and dias <= DIAS_NOVO,
                    'memecoin': base in MEMECOINS, 'delisting': bool(avisos and avisos[0].startswith('A Binance')),
                    'liquido': vol >= VOLUME_MINIMO, 'avisos': avisos,
                    'filtros': {k: info[k] for k in ('step', 'tick', 'min_qtd', 'min_total')}})
    out.sort(key=lambda m: -m['volume_24h_eur'])
    return out, [f_t, f_p]


def _seguro(fn, *a):
    try:
        return fn(*a)
    except Exception:
        return None
