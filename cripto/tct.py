"""Robô a fingir da estratégia TCT (The Composite Trader) no Nasdaq, em gráficos de 5 minutos, a subir e a descer.

É uma leitura do que é público: o curso é pago e parte é decidida a olho. Modelo: um intervalo (máximo e 1.º toque em baixo), o preço volta a
metade dele, o 2.º toque passa abaixo, o 3.º fica mais baixo ou mais alto do que o 2.º, e a entrada é quando uma vela fecha acima do máximo entre
os dois. Saída atrás do 3.º toque ou no topo do intervalo; tudo fechado no fim da sessão. A descer, é o espelho.
Teste a 17/12/2026, 60 dias: 16 operações, +0,40 por cada 1 arriscado (pode ser sorte). Escolhida por dar operações suficientes, não por ser a melhor:
em 2 minutos deu -0,30 ou +0,73 conforme a afinação. Não envia ordens nem usa a conta de ninguém.
"""
import externo

URL = 'https://query1.finance.yahoo.com/v8/finance/chart/NQ%3DF?range=1mo&interval=5m'
VELA, PAUSA, ATRASO = 300_000, 1_800_000, 900_000  # ms; a fonte tem uns 10 min de atraso e a última vela pode vir incompleta
PIVO, CUSTO = 3, 0.0002                             # velas de cada lado; custo de comprar e vender
INICIAL, RISCO = 50.0, 0.005


def velas(agora_ms):
    r = externo.obter_json(URL, 60)['chart']['result'][0]
    q = r['indicators']['quote'][0]
    return [(t * 1000, *x) for t, *x in zip(r['timestamp'], q['open'], q['high'], q['low'], q['close'])
            if None not in x and t * 1000 % VELA == 0 and t * 1000 + VELA + ATRASO <= agora_ms]


def sinais(v, n=PIVO):
    """{i: (saída, alvo)} para apostar na subida, com o que se sabe no fecho da vela i. Um pivô só conta n velas depois."""
    piv, out, usado = [], {}, None
    for i in range(2 * n, len(v)):
        k = i - n
        h, l = v[k][2], v[k][3]
        topo = all(v[j][2] < h for j in range(k - n, k)) and all(v[j][2] <= h for j in range(k + 1, i + 1))
        fundo = all(v[j][3] > l for j in range(k - n, k)) and all(v[j][3] >= l for j in range(k + 1, i + 1))
        for ok, tipo, p in ((topo, 1, h), (fundo, -1, l)):
            if ok and piv and piv[-1][1] == tipo:
                if (p - piv[-1][2]) * tipo > 0:
                    piv[-1] = (k, tipo, p)
            elif ok:
                piv.append((k, tipo, p))
        u = (piv[:-1] if piv and piv[-1][1] == -1 else piv)[-5:]
        if len(u) < 5:
            continue
        (_, _, topo0), (_, _, toque1), (_, _, volta), (_, _, toque2), (k2, _, quebra) = u
        if k2 == usado or i - k2 < 2 or v[i][4] <= quebra:
            continue
        usado = k2
        meio, toque3 = (topo0 + toque1) / 2, min(x[3] for x in v[k2 + 1:i + 1])
        if (not any(x[4] > quebra for x in v[k2 + 1:i]) and 0 < toque1 - toque2 <= topo0 - meio and meio <= volta < topo0
                and quebra < topo0 and toque3 < meio):
            out[i] = (toque3, topo0)
    return out


def atualizar(antes, v):
    """Avança com as velas novas. O que já foi registado nunca muda. antes: o estado anterior, ou None na primeira vez (só conta daí em diante)."""
    if len(v) < 2:
        return antes
    if not antes:
        return {'desde': v[-1][0], 'visto': v[-1][0], 'banca': INICIAL, 'inicial': INICIAL, 'vendas': 0, 'ganhas': 0, 'ops': [], 'aberta': None, 'preco': v[-1][4]}
    e = {**antes, 'ops': list(antes['ops']), 'aberta': antes['aberta'] and dict(antes['aberta'])}
    sobe, desce = sinais(v), sinais([(t, -o, -l, -h, -c) for t, o, h, l, c in v])
    for i in range(len(v) - 1):  # a última vela espera pela seguinte, que diz se a sessão acabou e a que preço se entra
        t, abre, alto, baixo, fecha = v[i]
        if t <= e['visto']:
            continue
        e['visto'], fim, a = t, v[i + 1][0] - t >= PAUSA, e['aberta']
        if a:
            s = a['lado']
            pior, melhor = (baixo, alto) if s > 0 else (alto, baixo)
            # se a vela toca na saída e no alvo, conta a saída; se abre para lá da saída, é a esse preço
            x = (min(s * a['saida'], s * abre) * s if s * pior <= s * a['saida'] else a['alvo'] if s * melhor >= s * a['alvo'] else fecha if fim else None)
            if x is not None:
                r = (s * (x - a['entrada']) - CUSTO * a['entrada']) / abs(a['entrada'] - a['saida'])
                ganho = a['risco'] * r
                e['banca'] += ganho
                e['vendas'] += 1
                e['ganhas'] += ganho > 0
                e['ops'] = [*e['ops'], {**a, 'fechou': t, 'preco': x, 'resultado': ganho}][-50:]
                e['aberta'] = None
        elif not fim and (i in sobe or i in desce):
            s = 1 if i in sobe else -1
            saida, alvo = (s * p for p in (sobe if s > 0 else desce)[i])
            entrada = v[i + 1][1]
            if 0 < s * (entrada - saida) <= s * (alvo - entrada):  # o ganho possível tem de ser pelo menos igual à perda
                e['aberta'] = {'lado': s, 'abriu': v[i + 1][0], 'entrada': entrada, 'saida': saida, 'alvo': alvo, 'risco': e['banca'] * RISCO}
    # shortcut: de 3 em 3 meses o contrato da fonte muda e o gráfico dá um salto; fechar no fim do dia evita o pior. Usar o contrato exato se falsear sinais.
    e['preco'] = v[-1][4]
    return e
