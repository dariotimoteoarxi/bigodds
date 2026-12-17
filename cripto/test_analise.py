"""Testes da análise (sem rede):  cd cripto && python3 -m unittest test_analise"""
import datetime as dt
import math
import random
import unittest
from unittest import mock

import binance_publico as B
import bolsa
import criterios
import externo
import mercado
import minutos
import tct
import tendencia
import noticias
import sync


def dias(fechos):
    hoje = dt.datetime.now(dt.timezone.utc).date()
    return [((hoje - dt.timedelta(days=len(fechos) - 1 - i)).isoformat(), f) for i, f in enumerate(fechos)]


class SemOrdens(unittest.TestCase):
    def test_guarda_bloqueia_endpoints_de_ordens_e_conta(self):
        for caminho in ('/api/v3/order', '/api/v3/order/test', '/api/v3/account', '/sapi/v1/margin/order',
                        '/fapi/v1/order', '/api/v3/myTrades'):
            with self.assertRaises(B.AcessoBloqueado):
                B.validar_pedido('GET', caminho, {})

    def test_guarda_bloqueia_post_e_assinatura(self):
        with self.assertRaises(B.AcessoBloqueado):
            B.validar_pedido('POST', '/api/v3/klines', {})
        with self.assertRaises(B.AcessoBloqueado):
            B.validar_pedido('GET', '/api/v3/klines', {'symbol': 'BTCEUR', 'signature': 'x', 'timestamp': 1})

    def test_obter_aplica_a_guarda_antes_da_rede(self):
        with self.assertRaises(B.AcessoBloqueado):
            B.obter('/api/v3/order', symbol='BTCEUR')


class Criterios(unittest.TestCase):
    def test_passado_nao_ve_o_futuro(self):
        r = random.Random(1)
        xs = [100.0]
        for _ in range(600):
            xs.append(xs[-1] * math.exp(r.gauss(0.001, 0.03)))
        for i in (250, 400):  # mudar os dias seguintes não pode mudar a regra do dia i
            self.assertEqual(criterios.regras(xs, xs, i, i), criterios.regras(xs[:i + 1] + [1.0] * 50, xs[:i + 1] + [1.0] * 50, i, i))

    def test_custos_pioram_o_resultado_e_queda_nao_compra(self):
        sobe = [100 * 1.002 ** i * (1 + 0.01 * (i % 2)) for i in range(600)]
        barato, caro = (criterios.testar_no_passado(sobe, sobe, x) for x in (0.1, 1.5))
        self.assertGreater(barato['resultado'], 0)
        self.assertLess(caro['resultado'], barato['resultado'])
        desce = sobe[::-1]
        self.assertEqual(criterios.testar_no_passado(desce, desce, 0.1)['operacoes'], 0)

    def test_veredictos_e_dados_para_quem_ja_tem_a_moeda(self):
        m = {'par': 'XEUR', 'base': 'X', 'preco': 1, 'var24h': 0, 'avisos': ['a'], 'liquido': True, 'delisting': False, 'memecoin': False, 'novo': False}
        with mock.patch.object(B, 'velas', lambda par, n: (dias([1.0 + i / 1000 for i in range(600)]), {})):
            for mau in ({'delisting': True}, {'memecoin': True}, {'liquido': False}, {'novo': True}):
                a = criterios.analisar([{**m, **mau}], 0.4)['ativos'][0]
                self.assertEqual(a['estado'], 'evitar')
                self.assertGreater(a['media50'], 0)  # o aviso de saída funciona mesmo nas moedas a evitar
            self.assertEqual(criterios.analisar([m], 0.4)['ativos'][0]['estado'], 'cumpre')


class Noticias(unittest.TestCase):
    def test_so_fontes_autorizadas(self):
        for url in ('https://exemplo.com/x', 'http://cointelegraph.com/rss', 'file:///etc/passwd'):
            with self.assertRaises(externo.FonteBloqueada):
                externo.obter(url)

    def test_delisting_e_classificacao(self):
        self.assertEqual(noticias._delist_ativos('Binance Will Delist GLMR, GNS and HEI on 2026-12-16'), ['GLMR', 'GNS', 'HEI'])
        self.assertEqual(noticias.classificar('Exchange hit by $3M exploit'), ('Segurança', 'alta'))
        self.assertEqual(noticias.ativos_mencionados('Bitcoin and SOL rally', {'SOL'}), ['BTC', 'SOL'])

    def test_fonte_em_baixo_nao_esconde_as_outras_e_links_so_https(self):
        rss = (b'<rss><channel><item><title>Bom</title><link>https://a.pt/1</link></item>'
               b'<item><title>Mau</title><link>javascript:alert(1)</link></item></channel></rss>')
        def falso(url, ttl=0):
            if 'decrypt' in url or 'binance' in url:
                raise OSError('em baixo')
            return rss
        with mock.patch.object(externo, 'obter', falso), mock.patch.dict(noticias._ultimo_bom, clear=True):
            n = noticias.noticias()
        self.assertEqual({i['titulo'] for i in n['itens']}, {'Bom'})
        self.assertEqual(len(n['falhas']), 2)

    def test_delisting_conhecido_nao_desaparece_se_a_fonte_falhar(self):
        item = {'titulo': 'x', 'link': 'https://a', 'fonte': 'Binance', 'data': None, 'tema': 'Delisting na Binance',
                'importancia': 'alta', 'ativos': ['ADA'], 'pares': []}
        with mock.patch.object(externo, 'obter', side_effect=OSError), mock.patch.dict(noticias._ultimo_bom, clear=True):
            with mock.patch.object(noticias, 'binance', lambda: [item]):
                noticias.noticias()
            n = noticias.noticias()
        self.assertEqual(noticias.delistings(n['itens'])[0], {'ADA'})
        self.assertTrue(any(f.startswith('Binance') for f in n['falhas']))

    def test_noticias_sem_falsos_alarmes(self):
        self.assertEqual(noticias.ativos_mencionados('Bitcoin near record high', {'NEAR'}), ['BTC'])
        self.assertEqual(noticias.classificar('US Justice Department hit by AI-powered hackers')[1], 'baixa')
        self.assertNotEqual(noticias.classificar('Solana hackathon opens')[0], 'Segurança')
        self.assertEqual(noticias._delist_ativos('Binance Will Delist A1, B2, and C3 on 2026-01-01'), ['A1', 'B2', 'C3'])


class Mexc(unittest.TestCase):
    LISTA = [{'par': b + 'EUR', 'base': b, 'preco': 9.0, 'avisos': []} for b in ('AAA', 'BBB', 'CCC', 'DDD')]

    def responde(self, url, ttl=600):
        par = lambda s, st=False: {'symbol': s, 'status': '1', 'isSpotTradingAllowed': True, 'baseAssetPrecision': 3, 'quotePrecision': 2, 'baseSizePrecision': '0', 'st': st}
        if url.endswith('exchangeInfo'):
            return {'symbols': [par('AAAEUR'), par('AAAUSDT'), par('BBBUSDT', True), {**par('CCCEUR'), 'isSpotTradingAllowed': False}]}
        return [{'symbol': s, 'bidPrice': b, 'askPrice': a} for s, b, a in (('AAAEUR', '10', '10.2'), ('AAAUSDT', '11', '11'), ('BBBUSDT', '11', '11'), ('CCCEUR', '1', '1'), ('EURUSDT', '1.1', '1.1'))]

    def test_prefere_euros_e_inclui_a_troca_por_usdt(self):
        with mock.patch.object(externo, 'obter_json', self.responde):
            (a, b), falhas = mercado.na_mexc(self.LISTA)
        self.assertEqual((a['mexc'], b['mexc'], falhas), ('AAAEUR', 'BBBUSDT', []))  # suspensas e inexistentes saem
        self.assertEqual((a['filtros']['step'], a['filtros']['tick']), ('0.001', '0.01'))
        self.assertIn('1,98 %', a['avisos'][0])
        self.assertAlmostEqual(b['preco'], 10)
        self.assertAlmostEqual(b['spread'], 0.0016)
        self.assertEqual(len(b['avisos']), 2)

    def test_mexc_em_baixo_mantem_os_pares_conhecidos(self):
        with mock.patch.object(externo, 'obter_json', side_effect=OSError):
            lista, falhas = mercado.na_mexc(self.LISTA, [{'par': 'AAAEUR', 'mexc': 'AAAEUR'}])
        self.assertEqual(([m['par'] for m in lista], lista[0]['preco'], falhas), (['AAAEUR'], 9.0, ['MEXC: OSError']))


class Tendencia(unittest.TestCase):
    dias = lambda self, xs: [((dt.date(2024, 1, 1) + dt.timedelta(i)).isoformat(), x) for i, x in enumerate(xs)]

    def test_sobe_entra_e_vira_sai(self):
        self.assertIsNone(tendencia.ler(self.dias([100.0] * 300)))  # histórico curto
        plano = [100 + i % 2 for i in range(450)]
        fora = tendencia.ler(self.dias(plano))
        self.assertEqual((fora['forca'], fora['peso'], fora['sair']), (0, 0, None))
        self.assertEqual(fora['entrar'], 101)
        sobe = plano + [102 + i for i in range(30)]
        dentro = tendencia.ler(self.dias(sobe))
        self.assertEqual(dentro['forca'], 9)
        self.assertIsNone(dentro['entrar'])
        self.assertTrue(dentro['sair_tudo'] <= dentro['sair'] < dentro['fecho'])
        self.assertEqual(dentro['sinais'], [{'dia': self.dias(sobe)[450][0], 'de': 0, 'para': 9}])
        # os preços mostrados são mesmo os que mudam a decisão no fecho seguinte
        ler = lambda x: tendencia.ler(self.dias(sobe + [x]))['forca']
        self.assertEqual(ler(dentro['sair'] + 0.01), 9)
        self.assertLess(ler(dentro['sair'] - 0.01), 9)
        self.assertGreater(ler(dentro['sair_tudo'] + 0.01), 0)
        self.assertEqual(ler(dentro['sair_tudo'] - 0.01), 0)
        self.assertGreater(tendencia.ler(self.dias(plano + [fora['entrar'] + 0.01]))['forca'], 0)


class Minutos(unittest.TestCase):
    def test_robo_so_avanca_e_paga_custos(self):
        rnd = random.Random(4)
        x, v = 100.0, []
        for i in range(900):
            x *= 1 + rnd.gauss(0, 0.004)
            v.append((1_700_000_000_000 + i * 900_000, x))
        par, custo = next(iter(minutos.ROBO.items()))
        inicio = minutos.atualizar(None, {par: v[:420]}, 1)
        self.assertEqual((inicio['ordens'], inicio['banca']), (0, 50.0))  # na primeira vez só marca o início
        tudo, aos = minutos.atualizar(inicio, {par: v}, 1), inicio
        for fim in range(430, 901, 47):
            novo = minutos.atualizar(aos, {par: v[:fim]}, 1)
            self.assertEqual(novo['ops'][:len(aos['ops'])], aos['ops'])  # o registado não muda
            aos = novo
        aos = minutos.atualizar(aos, {par: v}, 1)
        self.assertEqual((aos['ordens'], aos['vendas']), (tudo['ordens'], tudo['vendas']))  # aos bocados dá o mesmo que de uma vez
        self.assertAlmostEqual(aos['banca'], tudo['banca'])
        self.assertGreater(tudo['vendas'], 0)
        # conta feita à parte: parte decidida no fecho, ganho na vela seguinte, custo em cada troca
        ps = tendencia.pesos([f for _, f in v], minutos.ano_em_velas(v))
        valor, parte = 50 / len(minutos.ROBO), 0.0
        for i in range(420, 900):
            valor *= 1 + parte * (v[i][1] / v[i - 1][1] - 1)
            p = ps[i - 360]
            if abs(p - parte) > 0.1 or (p == 0 and parte):
                valor, parte = valor - abs(p - parte) * valor * custo, p
        self.assertAlmostEqual(tudo['contas'][par]['valor'], valor)
        self.assertEqual(minutos.atualizar(tudo, {}, 1), tudo)  # fonte em baixo: fica igual


class Tct(unittest.TestCase):
    def velas(self, n=9000, seed=3):
        r, p, out, t = random.Random(seed), 20000.0, [], 1_700_000_100_000
        for i in range(n):
            t += tct.VELA if i % 276 else 3_900_000  # uma pausa por dia
            a, p = p, p + r.gauss(0, 12)
            out.append((t, a, max(a, p) + abs(r.gauss(0, 5)), min(a, p) - abs(r.gauss(0, 5)), p))
        return out

    def test_aos_bocados_da_o_mesmo_e_nao_muda_o_passado(self):
        v = self.velas()
        inicio = tct.atualizar(None, v[:1000])
        self.assertEqual((inicio['vendas'], inicio['desde']), (0, v[999][0]))
        tudo, e = tct.atualizar(inicio, v), inicio
        for k in range(1000, len(v) + 1, 211):
            e2 = tct.atualizar(e, v[:k])
            self.assertEqual(e2['ops'][:len(e['ops'])], e['ops'])
            e = e2
        e = tct.atualizar(e, v)
        self.assertEqual(e, tudo)
        self.assertGreater(tudo['vendas'], 8)
        self.assertEqual({o['lado'] for o in tudo['ops']}, {1, -1})
        for o in tudo['ops']:
            self.assertGreater(o['abriu'], inicio['desde'])
            self.assertLess(o['fechou'] - o['abriu'], 24 * 36e5)  # nunca passa de um dia para o outro
            self.assertGreater(o['resultado'], -0.5)
            self.assertLessEqual(0, (o['alvo'] - o['entrada']) * o['lado'])

    def test_sinal_so_com_o_passado(self):
        v = self.velas(3000)
        s = tct.sinais(v)
        self.assertTrue(s)
        for i in s:
            self.assertEqual(tct.sinais(v[:i + 1])[i], s[i])

    def test_vela_por_fechar_nao_conta_e_fonte_em_baixo_nao_estraga(self):
        agora = 1_700_000_100_000 // tct.VELA * tct.VELA
        ts = [(agora - tct.VELA * k) // 1000 for k in (6, 4, 3, 1)] + [agora // 1000 + 32]
        q = {k: [1.0] * 5 for k in ('open', 'high', 'low', 'close')}
        with mock.patch.object(externo, 'obter_json', return_value={'chart': {'result': [{'timestamp': ts, 'indicators': {'quote': [q]}}]}}):
            self.assertEqual([x[0] // 1000 for x in tct.velas(agora)], ts[:2])
        with mock.patch.object(externo, 'obter_json', side_effect=OSError), mock.patch('builtins.print'):
            self.assertEqual(sync._tct({'ops': []}, dt.datetime.now(dt.timezone.utc)), {})


class Bolsa(unittest.TestCase):
    def serie(self, n=1200, deriva=0.0004, vol=0.012, seed=1):
        r, xs = random.Random(seed), [100.0]
        for _ in range(n):
            xs.append(xs[-1] * math.exp(r.gauss(deriva, vol)))
        return xs

    def test_rutura_nao_ve_o_futuro(self):
        xs = self.serie()
        for i in range(200, 1200, 37):
            self.assertEqual(bolsa.rutura(xs, i), bolsa.rutura(xs[:i + 1], i))

    def test_custos_pioram_e_classe_pequena_nao_e_aprovada(self):
        xs = self.serie()
        self.assertLess(sum(bolsa.operacoes(xs, 200, len(xs), 0.005)), sum(bolsa.operacoes(xs, 200, len(xs), 0.0)))
        sobe = [100 * 1.001 ** i for i in range(1200)]
        self.assertTrue(bolsa.avaliar([sobe] * 5)['aprovada'])
        self.assertFalse(bolsa.avaliar([sobe] * 4)['aprovada'])
        self.assertFalse(bolsa.avaliar([sobe[::-1]] * 9)['aprovada'])
        self.assertIsNone(bolsa.avaliar([sobe[:300]]))

    def test_escolha_do_dia_pelo_movimento_e_so_com_o_passado(self):
        dias = [(dt.date(2024, 1, 1) + dt.timedelta(days=i)).isoformat() for i in range(401)]
        a = [(str(k), 0.002, list(zip(dias, self.serie(400, 0, 0.002 * 3 ** k, k)))) for k in range(6)]
        x = bolsa.do_dia(a)
        self.assertEqual((x['lista'][0]['par'], x['entre'], x['dias']), ('5', 6, 386))
        self.assertGreater(x['mexeu_mais'], 0.7)
        a[5] = ('5', 0.1, a[5][2])  # caro de negociar: deixa de ser o melhor
        self.assertNotEqual(bolsa.do_dia(a)['lista'][0]['par'], '5')
        self.assertIsNone(bolsa.do_dia(a[:4]))

    def test_mensal_decide_so_no_fecho_do_mes_e_nao_ve_o_futuro(self):
        dias = [(dt.date(2023, 1, 1) + dt.timedelta(days=i)).isoformat() for i in range(700)]  # acaba a 30/11/2024: novembro ainda não conta
        v = [(d, 100 + i) for i, d in enumerate(dias)]
        m = bolsa.mensal(v)
        self.assertEqual((m['dentro'], m['dia'], m['vendas'], round(m['pior'], 3)), (True, '2024-10-31', 0, 0))
        self.assertLess(m['por_ano'], m['guardar_por_ano'])
        a = bolsa.mensal(v[:-1] + [(dias[-1], 1)])  # queda a meio do mês: só conta no próximo fecho
        self.assertEqual((a['dentro'], a['dia']), (True, '2024-10-31'))
        cai = bolsa.mensal([(d, 1000 - i) for i, d in enumerate(dias)])
        self.assertEqual((cai['dentro'], cai['por_ano'], cai['pior']), (False, 0, 0))
        self.assertIsNone(bolsa.mensal(v[:200]))

    def test_fonte_em_baixo_mantem_o_que_se_sabia(self):
        agora = dt.datetime(2026, 12, 17, 15, tzinfo=dt.timezone.utc)
        dias = [(dt.date(2023, 1, 1) + dt.timedelta(days=i)).isoformat() for i in range(1201)]
        with mock.patch.object(bolsa, 'velas', return_value={'NVD.DE': list(zip(dias, self.serie()))}):
            lista, fechos, _ = bolsa.mercados(agora)
        self.assertEqual([m['par'] for m in lista], ['NVDA.EUR'])
        self.assertIn('fechos:NVDA.EUR', fechos)
        with mock.patch.object(bolsa, 'velas', return_value={}):
            self.assertEqual(bolsa.mercados(agora, lista)[0], lista)

    def test_historico_errado_da_fonte_sai_mas_queda_recente_fica(self):
        mau = [(str(i), 13.07) for i in range(100)] + [(str(i), 2.3) for i in range(100, 400)]
        self.assertEqual(bolsa.limpar(mau)[0], ('100', 2.3))
        recente = [(str(i), 10.0) for i in range(400)] + [('400', 3.0)]
        self.assertEqual(bolsa.limpar(recente), recente)

    def test_lista_sem_repetidos_e_isin_valido(self):
        self.assertEqual(len({a[0] for a in bolsa.ATIVOS}), len(bolsa.ATIVOS))
        self.assertEqual(len({a[2] for a in bolsa.ATIVOS}), len(bolsa.ATIVOS))
        for a in bolsa.ATIVOS:
            d = ''.join(str(int(c, 36)) for c in a[3])
            soma = sum(sum(divmod(int(c) * (2 if i % 2 else 1), 10)) for i, c in enumerate(reversed(d)))
            self.assertEqual((len(a[3]), soma % 10), (12, 0), a[0])


class Publicar(unittest.TestCase):
    def test_sem_mercados_nao_apaga_a_ultima_analise(self):
        with mock.patch.object(mercado, 'mercados_eur', lambda *a: ([], [])), mock.patch.object(noticias, 'noticias', lambda **k: {'itens': []}):
            with self.assertRaises(SystemExit):
                sync.recolher({})


if __name__ == '__main__':
    unittest.main()
