"""Tarefa do GitHub: analisa o mercado e publica na KV da Cloudflare o que é igual para todos.

Não lê nem escreve o plano de ninguém (isso vive na D1 e só a app lhe mexe). Nenhuma chave da Binance é usada.
  python3 cripto/sync.py            publica
  python3 cripto/sync.py --ficheiro grava em cripto/ensaio.json, sem Cloudflare (para testar no PC)
"""
import datetime as dt
import json
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
sys.path.append(os.path.join(os.path.dirname(AQUI), 'cloud'))

import analise
import criterios
import mercado
import noticias

COMISSAO_PCT = 0.4  # a do teste do passado; a de cada pessoa só conta nas contas dela (core.js)


def recolher(fontes_anteriores):
    noticias._ultimo_bom.update(fontes_anteriores)  # um delisting já anunciado não desaparece se a fonte falhar hoje
    delist = noticias.delistings(noticias.noticias()['itens'])
    lista, fontes = mercado.mercados_eur(*delist)
    if not lista:
        raise SystemExit('A Binance não devolveu mercados: mantém-se a última análise publicada.')
    n = noticias.noticias(simbolos={m['base'] for m in lista})
    crit = criterios.analisar(lista, COMISSAO_PCT)
    ativos = {a['par']: a for a in crit['ativos']}
    return {
        'cripto:base': {'gerado': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
                        'mercados': [{**m, 'analise': ativos[m['par']]} for m in lista], 'fontes': fontes + [crit['fonte']],
                        'mercado_a_subir': crit['mercado_a_subir'], 'comissao_teste': COMISSAO_PCT, 'contexto': mercado.contexto()},
        'cripto:noticias': n,
        'cripto:oportunidades': analise.oportunidades(lista),
        'cripto:fontes': noticias._ultimo_bom,
    }


if __name__ == '__main__':
    if '--ficheiro' in sys.argv:
        tudo = recolher({})
        with open(os.path.join(AQUI, 'ensaio.json'), 'w', encoding='utf-8') as f:
            json.dump(tudo, f, ensure_ascii=False)
    else:
        from cf import CF
        cf = CF()
        tudo = recolher(json.loads(cf.kv_get('cripto:fontes') or '{}'))
        for chave, valor in tudo.items():
            cf.kv_put(chave, json.dumps(valor, ensure_ascii=False))
    b = tudo['cripto:base']
    print(f"cripto: {len(b['mercados'])} moedas, {sum(m['analise']['estado'] == 'cumpre' for m in b['mercados'])} passam nas regras, "
          f"{len(tudo['cripto:noticias']['itens'])} notícias, sem resposta: {tudo['cripto:noticias']['falhas'] + b['contexto']['falhas']}")
