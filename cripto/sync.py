"""Tarefa do GitHub: analisa o mercado e publica na D1 da Cloudflare o que é igual para todos.

Não lê nem escreve o plano de ninguém (só a app mexe nisso). Nenhuma chave da Binance é usada.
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
import binance_publico as B
import bolsa
import criterios
import mercado
import noticias
import tct
import tendencia

COMISSAO_PCT = 0.1  # no teste do passado; com DESLIZE dá 0,2 % por ordem, o custo real num par em euros da MEXC (metade da diferença de preços e até 0,05 %)


def _velas(par):
    try:
        return B.velas(par, criterios.HISTORICO)[0]  # em cache: já foi pedido pela análise
    except OSError:
        return None


def _tct(antes, agora):
    try:
        novo = tct.atualizar(antes, tct.velas(int(agora.timestamp() * 1000)))
    except (OSError, ValueError, LookupError, TypeError) as e:  # uma experiência não trava a análise: fica o que estava
        print('robô TCT sem dados:', type(e).__name__)
        return {}
    return {'tct': novo} if novo else {}


def recolher(fontes_anteriores, antes=None, tct_antes=None):
    """antes: a última análise publicada ('base'). Fora do horário das bolsas aproveita-a, e só volta a pedir de 6 em 6 horas."""
    agora, antes = dt.datetime.now(dt.timezone.utc), antes or {}
    noticias._ultimo_bom.update(fontes_anteriores)  # um delisting já anunciado não desaparece se a fonte falhar hoje
    delist = noticias.delistings(noticias.noticias()['itens'])
    lista, fontes = mercado.mercados_eur(*delist)
    if not lista:
        raise SystemExit('A Binance não devolveu mercados: mantém-se a última análise publicada.')
    lista, falhas_mexc = mercado.na_mexc(lista, antes.get('mercados', []))
    n = noticias.noticias(simbolos={m['base'] for m in lista})
    crit = criterios.analisar(lista, COMISSAO_PCT)
    velhos, em = [m for m in antes.get('mercados', []) if m.get('classe', 'cripto') != 'cripto'], antes.get('bolsa_em')
    if velhos and em and not bolsa.aberta(agora) and agora - dt.datetime.fromisoformat(em) < dt.timedelta(hours=6):
        da_bolsa, fechos_bolsa, testes = velhos, {}, antes['trading']
    else:
        da_bolsa, fechos_bolsa, testes = bolsa.mercados(agora, velhos)
        if fechos_bolsa:
            em = agora.isoformat(timespec='seconds')
        else:
            testes = antes.get('trading') or testes  # a fonte falhou: fica o que se sabia
    cripto = [[f for _, f in v] for m in lista if m['liquido'] and not m['memecoin'] and not m['novo'] and (v := _velas(m['par']))]
    hoje = agora.date().isoformat()
    do_dia = bolsa.do_dia([(m['par'], max(m['spread'] or 0, 0.001), [x for x in v if x[0] < hoje]) for m in lista
                           if m['liquido'] and not m['memecoin'] and not m['novo'] and not m['delisting'] and (v := _velas(m['par']))])
    testes = {**testes, 'cripto': bolsa.avaliar(cripto, 7), 'dia_cripto': do_dia}
    ctx = mercado.contexto()
    ctx['falhas'] = ctx['falhas'] + falhas_mexc
    ativos = {a['par']: a for a in crit['ativos']}
    for a in crit['ativos']:
        if 'regras' in a and (v := _velas(a['par'])):  # só as que passaram nos filtros de liquidez, idade e tipo
            a['trading'] = bolsa.trading(v, len(v) - (2 if v[-1][0] >= hoje else 1))
            if leitura := tendencia.ler([x for x in v if x[0] < hoje]):
                a['tendencia'] = leitura
    return {
        'base': {'gerado': agora.isoformat(timespec='seconds'), 'bolsa_em': em, 'trading': testes,
                 'mercados': [{**m, 'analise': ativos[m['par']]} for m in lista] + da_bolsa, 'fontes': fontes + [crit['fonte']],
                 'mercado_a_subir': crit['mercado_a_subir'], 'comissao_teste': COMISSAO_PCT,
                 'contexto': {**ctx, 'bolsa': bolsa.contexto(da_bolsa)}},
        'noticias': n,
        'oportunidades': analise.oportunidades(lista),
        'fontes': noticias._ultimo_bom,
        **{'fechos:' + m['par']: velas for m in lista if (velas := _velas(m['par']))},
        **fechos_bolsa,
        **_tct(tct_antes, agora),
    }


if __name__ == '__main__':
    if '--ficheiro' in sys.argv:
        tudo = recolher({})
        with open(os.path.join(AQUI, 'ensaio.json'), 'w', encoding='utf-8') as f:
            json.dump(tudo, f, ensure_ascii=False)
    else:
        from cf import CF
        cf = CF()
        antes = cf.query("select chave, valor from cripto_analise where chave in ('fontes', 'base', 'tct')")
        antes = {x['chave']: json.loads(x['valor']) for x in antes}
        tudo = recolher(antes.get('fontes', {}), antes.get('base'), antes.get('tct'))
        # D1 e não KV: a KV grátis só aceita 1000 escritas por dia e o Bigodds precisa delas.
        # Em grupos, porque a D1 aceita até 100 valores por pedido; a 'base' vai no último, quando o resto já está.
        linhas = [(k, json.dumps(tudo[k], ensure_ascii=False, separators=(',', ':'))) for k in sorted(tudo, key=lambda k: k == 'base')]
        for i in range(0, len(linhas), 40):
            grupo = linhas[i:i + 40]
            cf.query('insert or replace into cripto_analise(chave, valor) values ' + ','.join(['(?,?)'] * len(grupo)), [x for l in grupo for x in l])
    b = tudo['base']
    print(f"cripto: {len(b['mercados'])} ativos ({sum(m['classe'] != 'cripto' for m in b['mercados'])} da bolsa, sinais {sum(m['analise'].get('trading', {}).get('sinal', False) for m in b['mercados'])}), {sum(m['analise']['estado'] == 'cumpre' for m in b['mercados'])} passam nas regras, "
          f"{len(tudo['noticias']['itens'])} notícias, sem resposta: {tudo['noticias']['falhas'] + b['contexto']['falhas']}")
    if e := tudo.get('tct'):
        hora = lambda ms: dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).strftime('%d/%m %H:%M')
        print(f"robô TCT (dinheiro a fingir): {e['vendas']} fechadas, {'uma' if e['aberta'] else 'nenhuma'} aberta, desde {hora(e['desde'])}, velas até {hora(e['visto'])} UTC")
