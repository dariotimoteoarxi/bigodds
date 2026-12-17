"""Novidades do setor: anúncios da Binance, notícias especializadas e o regulador europeu.

Classifica cada notícia por tema e importância e liga-a aos ativos que menciona.
Os títulos ficam na língua original (inglês): traduzi-los exigiria um serviço externo.
"""
import datetime as dt
import html
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime

import externo

BINANCE_LISTA = 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=15'
BINANCE_ARTIGO = 'https://www.binance.com/bapi/composite/v1/public/cms/article/detail/query?articleCode='
BINANCE_LINK = 'https://www.binance.com/pt/support/announcement/detail/'
CATALOGOS_BINANCE = {48: 'Nova listagem na Binance', 161: 'Delisting na Binance', 157: 'Manutenção na Binance'}
FEEDS = {
    'Cointelegraph': 'https://cointelegraph.com/rss',
    'The Block': 'https://www.theblock.co/rss.xml',
    'Decrypt': 'https://decrypt.co/feed',
    'ESMA (regulador europeu)': 'https://www.esma.europa.eu/rss.xml',
}
# (tema, importância, palavras). A primeira que encaixa decide o tema.
TEMAS = [
    ('Segurança', 'alta', ('hack', 'exploit', 'stolen', 'breach', 'drained', 'attacker', 'phishing', 'rug pull', 'insolv', 'bankrupt')),
    ('Stablecoins', 'alta', ('depeg', 'de-peg')),
    ('Regulação', 'alta', ('mica', 'esma', 'european union', ' eu ', 'portugal', 'bank of portugal', 'cmvm')),
    ('Regulação', 'media', (' sec ', 'cftc', 'regulat', 'lawsuit', 'court', ' ban ', 'sanction', 'tax', 'licen', 'compliance', 'legislat')),
    ('Mercado', 'media', ('etf', 'federal reserve', ' fed ', 'interest rate', 'inflation', 'liquidation', 'all-time high', 'crash', 'record high')),
    ('Stablecoins', 'media', ('stablecoin', 'tether', 'usdc')),
]
CRIPTO = r'crypto|bitcoin|\bbtc\b|ethereum|\bether|\beth\b|solana|\bxrp\b|token|coin\b|coins\b|blockchain|onchain|on-chain|defi\b|wallet|exchange|binance|coinbase|kraken|tether|\bmica\b|federal reserve|\bfed\b'
NOMES = {'BITCOIN': 'BTC', 'ETHEREUM': 'ETH', 'ETHER': 'ETH', 'SOLANA': 'SOL', 'RIPPLE': 'XRP', 'CARDANO': 'ADA',
         'DOGECOIN': 'DOGE', 'LITECOIN': 'LTC', 'CHAINLINK': 'LINK', 'POLKADOT': 'DOT', 'AVALANCHE': 'AVAX',
         'TRON': 'TRX', 'POLYGON': 'POL', 'STELLAR': 'XLM', 'TONCOIN': 'TON'}


def _data_iso(ms=None, texto=None):
    try:
        d = dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc) if ms else parsedate_to_datetime(texto)
        return d.astimezone(dt.timezone.utc).isoformat(timespec='minutes')
    except (TypeError, ValueError, OverflowError):
        return None


def classificar(titulo, resumo=''):
    t = f' {titulo} {resumo} '.lower().replace('hackathon', '')
    if not re.search(CRIPTO, t):
        return 'Outros', 'baixa'  # os sites também publicam notícias gerais de tecnologia
    for tema, imp, palavras in TEMAS:
        if any(p in t for p in palavras):
            return tema, imp
    return 'Setor', 'baixa'


def ativos_mencionados(texto, simbolos):
    palavras = set(re.findall(r'[A-Za-z0-9]{2,12}', texto))
    achados = {p for p in palavras if p.isupper() and p in simbolos}
    achados |= {NOMES[p.upper()] for p in palavras if p[0].isupper() and p.upper() in NOMES}
    return sorted(achados)


def _delist_ativos(titulo):
    m = re.search(r'Delist (.+?) on \d{4}', titulo)
    return [x for x in re.split(r',\s*(?:and\s+)?|\s+and\s+', m.group(1)) if re.fullmatch(r'[A-Z0-9]{2,12}', x)] if m else []


def binance():
    dados = externo.obter_json(BINANCE_LISTA, ttl=900)['data']['catalogs']
    out = []
    for cat in dados:
        tema = CATALOGOS_BINANCE.get(cat['catalogId'])
        if not tema:
            continue
        for a in cat['articles']:
            item = {'titulo': a['title'], 'link': BINANCE_LINK + a['code'], 'fonte': 'Binance (anúncios oficiais)',
                    'data': _data_iso(ms=a['releaseDate']), 'tema': tema,
                    'importancia': 'alta' if cat['catalogId'] == 161 else 'media', 'ativos': [], 'pares': []}
            if cat['catalogId'] == 161 and re.search(r'Margin|Futures|Loan|Earn|Convert|Alpha', a['title']):
                item.update(tema='Delisting noutros produtos Binance', importancia='media')  # não afeta o Spot
            elif cat['catalogId'] == 161:
                item['ativos'] = _delist_ativos(a['title'])
                if 'Removal of Spot Trading Pairs' in a['title']:
                    try:
                        corpo = externo.obter_json(BINANCE_ARTIGO + a['code'], ttl=3600)['data'].get('body') or ''
                        item['pares'] = sorted(set(re.findall(r'\b([A-Z0-9]{2,12}/[A-Z]{3,5})\b', corpo)))
                    except (OSError, ValueError, KeyError):
                        pass
            out.append(item)
    return out


def feed(nome, url, simbolos):
    raiz = ET.fromstring(externo.obter(url, ttl=900))
    out = []
    for i in list(raiz.iter('item'))[:25]:
        titulo = html.unescape(i.findtext('title') or '').strip()
        resumo = re.sub(r'<[^>]+>', ' ', html.unescape(i.findtext('description') or ''))[:400]
        link = (i.findtext('link') or '').strip()
        if not titulo or not link.startswith('https://'):
            continue
        tema, imp = classificar(titulo, resumo)
        if nome.startswith('ESMA'):
            if not re.search(r'crypto|mica|digital asset', f'{titulo} {resumo}', re.I):
                continue  # da ESMA só interessa o que toca em cripto
            tema, imp = 'Regulação', 'alta'
        out.append({'titulo': titulo, 'link': link, 'fonte': nome, 'data': _data_iso(texto=i.findtext('pubDate')),
                    'tema': tema, 'importancia': imp, 'ativos': ativos_mencionados(f'{titulo} {resumo}', simbolos),
                    'pares': []})
    return out


_ultimo_bom = {}  # por fonte: se falhar, mantém-se o que se sabia (um delisting não desaparece)


def noticias(simbolos=(), meus=()):
    """Todas as novidades, das mais importantes para as menos; sobe a importância do que toca nos teus ativos."""
    simbolos, meus = set(simbolos), set(meus)
    tarefas = {'Binance (anúncios oficiais)': binance, **{n: (lambda n=n, u=u: feed(n, u, simbolos)) for n, u in FEEDS.items()}}
    itens, falhas = [], []
    with ThreadPoolExecutor(5) as ex:
        futuros = {n: ex.submit(f) for n, f in tarefas.items()}
        for nome, fut in futuros.items():
            try:
                _ultimo_bom[nome] = fut.result()
            except Exception as e:  # uma fonte em baixo não pode esconder as outras
                falhas.append(f'{nome}: {type(e).__name__}')
            itens += [dict(i) for i in _ultimo_bom.get(nome, [])]
    for i in itens:
        toca = meus & (set(i['ativos']) | {p.split('/')[0] for p in i['pares']})
        i['teus_ativos'] = sorted(toca)
        i['grave'] = i['importancia'] == 'alta'
        if toca and i['importancia'] == 'media':
            i['importancia'] = 'alta'
    ordem = {'alta': 0, 'media': 1, 'baixa': 2}
    itens.sort(key=lambda i: (i['data'] or ''), reverse=True)
    itens.sort(key=lambda i: ordem[i['importancia']])
    return {'itens': itens, 'falhas': falhas,
            'nota': 'Títulos na língua original. A importância é calculada por regras simples (tema, ativos teus); lê sempre a fonte.'}


def delistings(itens):
    """Ativos e pares com saída anunciada na Binance."""
    ativos, pares = set(), set()
    for i in itens:
        if i['tema'] == 'Delisting na Binance':
            ativos |= set(i['ativos'])
            pares |= {p.replace('/', '') for p in i['pares']}
    return ativos, pares
