"""Binance -- só dados públicos de mercado Spot.

Guarda: só GET, só os caminhos da lista abaixo, nunca chave API nem assinatura.
Não existe neste módulo (nem em lado nenhum do MVP) forma de enviar ordens.
Cada resposta leva a fonte e a hora a que foi obtida.
"""
import datetime as dt
import json
import time
import urllib.parse
import urllib.request

BASE = 'https://data-api.binance.vision'  # só dados públicos; api.binance.com recusa os servidores do GitHub (451)
CAMINHOS_PERMITIDOS = {
    '/api/v3/ticker/24hr',
    '/api/v3/ticker/bookTicker',
    '/api/v3/klines',
    '/api/v3/exchangeInfo',
}
PARAMS_PROIBIDOS = {'signature', 'timestamp', 'recvWindow', 'apiKey'}
CACHE_TTL = 60
_cache = {}


class AcessoBloqueado(Exception):
    pass


def validar_pedido(metodo, caminho, params):
    if metodo != 'GET':
        raise AcessoBloqueado(f'Método {metodo} bloqueado: o MVP só lê dados públicos.')
    if caminho not in CAMINHOS_PERMITIDOS:
        raise AcessoBloqueado(f'Caminho {caminho} fora da lista de dados públicos Spot.')
    proibidos = PARAMS_PROIBIDOS & set(params)
    if proibidos:
        raise AcessoBloqueado(f'Parâmetros de pedido assinado bloqueados: {sorted(proibidos)}')


def obter(caminho, _ttl=CACHE_TTL, **params):
    validar_pedido('GET', caminho, params)
    url = BASE + caminho + ('?' + urllib.parse.urlencode(params) if params else '')
    hit = _cache.get(url)
    if hit and time.time() - hit[0] < _ttl:
        return hit[1]
    req = urllib.request.Request(url, headers={'User-Agent': 'crypto-mentor'})
    with urllib.request.urlopen(req, timeout=10) as r:
        dados = json.load(r)
    fonte = {'fonte': f'Binance API pública ({caminho})',
             'obtido_em': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')}
    _cache[url] = (time.time(), (dados, fonte))
    return dados, fonte


def pares_spot(simbolos):
    """Filtros (quantidade, mínimo) dos pares que existem e negoceiam em Spot."""
    dados, fonte = obter('/api/v3/exchangeInfo', symbols=json.dumps(simbolos, separators=(',', ':')))
    out = {}
    for s in dados['symbols']:
        if s['status'] != 'TRADING' or not s.get('isSpotTradingAllowed'):
            continue
        f = {x['filterType']: x for x in s['filters']}
        minimo = f.get('NOTIONAL') or f.get('MIN_NOTIONAL') or {}
        out[s['symbol']] = {'base': s['baseAsset'], 'cotacao': s['quoteAsset'],
                            'step': f['LOT_SIZE']['stepSize'], 'tick': f['PRICE_FILTER']['tickSize'],
                            'min_qtd': f['LOT_SIZE']['minQty'],
                            'min_total': minimo.get('minNotional', '0')}
    return out, fonte


def velas(simbolo, n=90):
    """[(data UTC, fecho)] por dia; a última é a de hoje, ainda por fechar."""
    dados, fonte = obter('/api/v3/klines', _ttl=900, symbol=simbolo, interval='1d', limit=n)
    return [(dt.datetime.fromtimestamp(k[0] / 1000, dt.timezone.utc).date().isoformat(), float(k[4])) for k in dados], fonte


def velas_diarias(simbolo, n=90):
    pares, fonte = velas(simbolo, n)
    return [f for _, f in pares], fonte


def livro(simbolo):
    d, fonte = obter('/api/v3/ticker/bookTicker', symbol=simbolo)
    return float(d['bidPrice']), float(d['askPrice']), fonte


def ticker_24h(simbolos):
    dados, fonte = obter('/api/v3/ticker/24hr', symbols=json.dumps(simbolos, separators=(',', ':')))
    return {d['symbol']: d for d in dados}, fonte


def ticker_24h_todos():
    dados, fonte = obter('/api/v3/ticker/24hr')
    return {d['symbol']: d for d in dados}, fonte


def primeiro_dia(simbolo):
    """Data da primeira vela diária: diz há quanto tempo o mercado existe."""
    dados, _ = obter('/api/v3/klines', _ttl=86400, symbol=simbolo, interval='1d', startTime=0, limit=1)
    return dt.datetime.fromtimestamp(dados[0][0] / 1000, dt.timezone.utc).date() if dados else None
