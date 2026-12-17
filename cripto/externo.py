"""Leitura de fontes públicas que não são a API de negociação da Binance.

Só GET, só os anfitriões da lista, com cache. O conteúdo é de terceiros: a
interface escapa-o sempre e nunca segue instruções nele.
"""
import json
import threading
import time
import urllib.parse
import urllib.request

ANFITRIOES = {
    'api.coingecko.com',        # capitalização global e dominância
    'api.mexc.com',             # moedas e preços da plataforma onde a conta está
    'api.alternative.me',       # índice de medo e ganância
    'www.binance.com',          # anúncios: listagens, delistings, manutenção
    'cointelegraph.com', 'www.theblock.co', 'decrypt.co',  # notícias do setor
    'www.esma.europa.eu',       # regulador europeu (MiCA)
    'query1.finance.yahoo.com',  # preços de ações, ETF e matérias-primas (não oficial)
    'eco.sapo.pt', 'www.jornaldenegocios.pt',  # economia e bolsa, em português
    'www.ecb.europa.eu', 'www.federalreserve.gov',  # decisões de juros
}
_cache, _lock = {}, threading.Lock()


class FonteBloqueada(Exception):
    pass


def obter(url, ttl=600):
    host = urllib.parse.urlparse(url).hostname
    if urllib.parse.urlparse(url).scheme != 'https' or host not in ANFITRIOES:
        raise FonteBloqueada(f'Fonte fora da lista autorizada: {host}')
    with _lock:
        hit = _cache.get(url)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (crypto-mentor)',
                                               'Accept': 'application/json, application/xml, text/xml, */*'})
    with urllib.request.urlopen(req, timeout=12) as r:
        dados = r.read(3_000_000)  # limite: uma fonte não pode encher a memória
    with _lock:
        _cache[url] = (time.time(), dados)
    return dados


def obter_json(url, ttl=600):
    return json.loads(obter(url, ttl))
