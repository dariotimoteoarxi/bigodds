"""Testes da análise (sem rede):  cd cripto && python3 -m unittest test_analise"""
import datetime as dt
import math
import random
import unittest
from unittest import mock

import binance_publico as B
import criterios
import externo
import mercado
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


class Publicar(unittest.TestCase):
    def test_sem_mercados_nao_apaga_a_ultima_analise(self):
        with mock.patch.object(mercado, 'mercados_eur', lambda *a: ([], [])), mock.patch.object(noticias, 'noticias', lambda **k: {'itens': []}):
            with self.assertRaises(SystemExit):
                sync.recolher({})


if __name__ == '__main__':
    unittest.main()
