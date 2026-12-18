// node cripto/test-core.mjs  (sem rede)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from './core.js';
import { avisar, d1, enviarAviso } from './avisar.mjs';
import { falsa } from './falsa-cloudflare.mjs';

const agora = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Lisbon' }).replace(' ', 'T');
const diasAntes = n => new Date(Date.parse(agora + 'Z') - n * 864e5).toISOString().slice(0, 16);
const LIM = { capital_inicial: 100, max_por_operacao: 20, exposicao_max: 60, perda_max_por_operacao: 2, perda_max_mensal: 10, max_operacoes_semana: 3, comissao_pct: 0.4, comissao_bolsa_eur: 1 };
const op = (tipo, quantidade, preco, data, x = {}) => ({ tipo, par: 'BTCEUR', quantidade, preco, data, comissao_eur: 0, stop: null, ...x });
const perto = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

// FIFO, comissões, dias e IRS
let f = C.fifo([op('compra', 1, 10, '2024-01-01T10:00:00', { comissao_eur: 1 }), op('compra', 1, 20, '2025-01-01T10:00:00'), op('venda', 1.5, 30, '2025-06-01T10:00:00', { comissao_eur: 3 })]);
perto(f.vendas[0].resultado, 45 - 3 - 11 - 10); perto(f.lotes.BTCEUR[0].quantidade, 0.5);
assert.deepEqual(f.vendas[0].partes.map(p => p.dias), [517, 151]);
assert.throws(() => C.fifo([op('compra', 1, 10, '2025-01-01'), op('venda', 1.1, 10, '2025-01-02')]), /sem os ter comprado/);
const irs = C.csvIrs([op('compra', 1, 10, '2024-01-01T10:00:00'), op('venda', 1, 30, '2025-01-01T10:00:00')]);
assert.ok(irs.startsWith('﻿') && irs.includes('20,00;366;Excluído'));
assert.equal(C.csvIrs([op('compra', 1, 10, '2024-01-01'), op('venda', 1, 30, '2024-12-30')]).includes('Tributável'), true);  // 364 dias

// Montante pelo risco: saindo no preço definido, com comissões, perde-se a perda aceite
const c0 = C.carteira([], agora), m = C.montantePorRisco(LIM, c0, 0.2, 'BTCEUR'), t = 0.004;
assert.ok(m <= 20 && m * (1 - (1 - t) * 0.8 * (1 - t)) <= 2.01, String(m));
assert.equal(C.montantePorRisco({ ...LIM, perda_max_por_operacao: 0.5 }, c0, 0.9, 'BTCEUR'), 0);  // menos do que a compra mínima
assert.equal(C.perdaAceite(LIM, { realizado: -50 }), 1); assert.equal(C.perdaAceite(LIM, { realizado: 50 }), 2);
assert.equal(C.arredondarAbaixo(0.0078999, '0.00010000'), 0.0078); assert.equal(C.arredondarAbaixo(0.3, '0.1'), 0.3); assert.equal(C.arredondarAbaixo(3517.9, '1.00'), 3517);
assert.ok(!C.eur(0.0000031).startsWith('0,0000 '));

// Limites
const cheia = C.carteira([1, 2, 3].map(i => op('compra', 1, 19, diasAntes(i))), agora);
assert.equal(C.verificarLimites(LIM, cheia, 25).length, 3);  // máximo por compra, total investido, operações da semana
const perda = C.carteira([op('compra', 1, 20, agora), op('venda', 1, 9, agora)], agora);
assert.ok(C.verificarLimites(LIM, perda, 0).some(x => x.includes('Pausa')));

// Banca: mercado fechado mantém o preço de compra; com preços usa-os
assert.deepEqual(C.evolucao(LIM, [op('compra', 1, 10, '2026-01-01T10:00:00')], {}, '2026-01-03').map(x => x.valor), [100, 99.96, 99.96, 99.96]);
assert.equal(C.evolucao(LIM, [op('compra', 1, 10, '2026-01-01T10:00:00')], { BTCEUR: { '2026-01-03': 15 } }, '2026-01-03').at(-1).valor, 104.94);
const p = C.periodico(Array(29).fill(10), 5, 4, () => 0); assert.equal(p.periodico.resultado, 0); assert.equal(p.investido, 20);

// --- pela API, com a Binance simulada ---
const analise = { estado: 'esperar', motivos: [], queda: 0.2, media50: 9, fecho: 10, pior7: -0.3, regras: [{ texto: 'O mercado em geral está a subir', ok: false }], passado: null };
const moeda = (base, x = {}) => ({ par: base + 'EUR', mexc: base + 'EUR', base, preco: 10, var24h: 0, avisos: [], delisting: false, filtros: { step: '0.00100000', tick: '0.01', min_qtd: '0.001', min_total: '5' }, analise, ...x });
const BASE = { gerado: new Date().toISOString(), mercados: [moeda('BTC'), moeda('LUNA'), moeda('ADA', { delisting: true }), moeda('SOL', { analise: { ...analise, estado: 'cumpre', regras: [] } })], mercado_a_subir: false, comissao_teste: 0.4, contexto: {} };
const NOT = { itens: [{ titulo: '=x', ativos: ['BTC'], pares: [], importancia: 'media', tema: 'Mercado', data: null }], falhas: [], nota: '' };
const FECHOS = Array.from({ length: 800 }, (_, i) => [new Date(Date.now() - (799 - i) * 864e5).toISOString().slice(0, 10), 10]);
const DADOS = { base: BASE, noticias: NOT, 'fechos:BTCEUR': FECHOS };
let env = falsa(DADOS), vivos = { BTCEUR: [8, 8.1], LUNAEUR: [0, 0], ADAEUR: [1, 1], SOLEUR: [10, 10] };
// Só pode sair um pedido: a lista completa de preços públicos da MEXC. vivos: {par: [compra, venda]}, ou texto estragado, ou null (MEXC em baixo)
const mexc = async (u, o = {}) => { assert.equal(u, 'https://api.mexc.com/api/v3/ticker/bookTicker'); assert.ok(!o.method && !o.headers && !o.body); if (!vivos) return new Response('', { status: 503 });
  return new Response(typeof vivos === 'string' ? vivos : JSON.stringify(Object.entries(vivos).map(([symbol, [b, a]]) => ({ symbol, bidPrice: String(b), askPrice: String(a) })))); };
globalThis.fetch = mexc;
const call = async (rota, corpo, chave = 'segredo-de-teste', x = {}) => {
  const r = await C.handle(new Request('https://x/api/' + rota, { method: corpo === undefined ? 'GET' : 'POST', headers: { ...(chave !== null ? { 'x-chave': encodeURIComponent(chave) } : {}), 'content-type': 'application/json', },
    body: corpo === undefined ? undefined : JSON.stringify(corpo), ...x }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j };
};
const compra = (x = {}) => ({ tipo: 'compra', par: 'BTCEUR', quantidade: '1', preco: '10', comissao_eur: '0,04', stop: '9', justificacao: 'teste', data: diasAntes(5), ...x });

// Acesso
for (const k of [null, '', 'errada', 'segredo-de-test', 'segredo-de-teste1']) for (const rota of ['hoje', 'plano', 'exportar/irs.csv']) if (k === null || rota === 'hoje') assert.equal((await call(rota, undefined, k)).s, 401);
assert.equal((await call('decisoes', compra(), 'errada')).s, 401);
assert.equal((await call('plano', undefined, 'maçã:2')).s, 200);  // acentos e «:» na palavra-passe

// Verificação pública: diz se funciona, sem dados de ninguém
let sd = await call('saude', undefined, null); assert.equal(sd.s, 200); assert.deepEqual(Object.keys(sd.j), ['ok', 'analise']);


// Entradas recusadas
for (const x of [{ preco: '42.406' }, { preco: '42.406,50' }, { quantidade: '-1' }, { quantidade: 'abc' }, { quantidade: '' }, { stop: '11' }, { comissao_eur: '5' }, { justificacao: ' ' }, { par: 'BTCUPEUR' }, { par: 'BTCUSDT' },
  { par: "x' or 1=1--" }, { tipo: 'margem' }, { data: diasAntes(-2) }, { data: '2026-02-31T10:00' }, { data: 'x' }, { quantidade: true }]) assert.equal((await call('decisoes', compra(x))).s, 400, JSON.stringify(x));
for (const corpo of [[], 'x', null, 3]) assert.equal((await call('decisoes', corpo)).s, 400);
assert.equal((await call('decisoes', { x: 'a'.repeat(40000) })).s, 413);
for (const x of [{ capital_inicial: 101 }, { perda_max_mensal: null }, { perda_max_mensal: -1 }, { max_por_operacao: '20' }, { max_por_operacao: 70 }, { comissao_pct: 5 }]) assert.equal((await call('limites', x)).s, 400, JSON.stringify(x));
assert.equal((await call('limites', { ...LIM, modo: 'automatico' })).s, 200);
assert.equal((await call('plano')).j.modo.id, 'manual');  // não há forma de mudar de modo
for (const rota of ['ordens', 'order', 'limites/../ordens']) assert.equal((await call(rota, {})).s, 404);

// Compra, posição, avisos: uma moeda sem preço não desliga os avisos das outras
assert.equal((await call('decisoes', compra())).s, 200);
assert.match((await call('decisoes', compra())).j.erro, /duas vezes/);
await call('decisoes', compra({ par: 'LUNAEUR' })); await call('decisoes', compra({ par: 'XMREUR', stop: '' }));
let h = (await call('hoje')).j, altos = h.alertas.filter(a => a.nivel === 'alta').map(a => a.texto).join('|');
assert.match(altos, /BTC: o preço .* decidiste sair/); assert.match(altos, /Sem preço atual para LUNA, XMR/);
assert.ok(h.alertas.some(a => /Notícia sobre BTC/.test(a.texto)) === false);  // só notícias graves viram aviso
assert.equal(h.noticias.length, 1); assert.equal(h.banca.serie.at(-1).valor, Math.round(h.banca.atual * 100) / 100); assert.equal(h.banca.serie.length, 7);
const sol = h.criterios.ativos.find(a => a.base === 'SOL'); assert.equal(sol.montante, 0); assert.ok(sol.montante_se_cumprisse > 0); assert.equal(h.bloqueios.length, 1);  // pausa: 3 operações na semana
assert.ok(h.criterios.ativos[0].base === 'SOL');

// Contas separadas
assert.equal((await call('plano', undefined, 'maçã:2')).j.posicoes.length, 0);
const id = (await call('plano')).j.historico.find(d => d.par === 'BTCEUR').id;
assert.equal((await call('decisoes/anular', { id, motivo: 'x' }, 'maçã:2')).s, 400);
await call('limites', { ...LIM, max_por_operacao: 10 }, 'maçã:2'); assert.equal((await call('plano')).j.limites.max_por_operacao, 20);
await call('licoes', { id: 'pares' }, 'maçã:2'); assert.equal((await call('plano')).j.aprendizagem.concluidas, 0); assert.equal((await call('licoes', { id: 'x' })).s, 400);

// Simulação: mesmo preço de saída e veredicto do Hoje
let s = (await call('simular?par=SOLEUR&montante=9')).j; assert.equal(s.estado, 'cumpre'); perto(s.risco.preco_stop, sol.stop); assert.ok(s.risco.perda_no_stop_eur <= 2); perto(s.quantidade, 0.9);
assert.equal((await call('simular?par=BTCEUR&montante=10')).j.estado, 'esperar');
assert.match((await call('simular?par=SOLEUR&montante=20')).j.risco.alertas.join(), /põe no máximo/);
for (const q of ['par=ADAEUR&montante=10', 'par=LUNAEUR&montante=10', 'par=NADAEUR&montante=10', 'par=SOLEUR&montante=1', 'par=SOLEUR&montante=x', 'par=SOLEUR&montante=10&preco=0.001', 'par=SOLEUR&montante=-5', 'par=SOLEUR&montante=Infinity']) assert.equal((await call('simular?' + q)).s, 400, q);
assert.equal((await call('periodico?par=BTCEUR&montante=5&semanas=12')).j.investido, 60); assert.equal((await call('periodico?par=BTCEUR&montante=5&semanas=999')).s, 400);

// Vendas em simultâneo: só uma entra
const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => call('decisoes', compra({ tipo: 'venda', preco: String(11 + i), data: diasAntes(1) }))));
assert.equal(rs.filter(r => r.s === 200).length, 1); assert.equal((await call('plano')).j.posicoes.some(x => x.par === 'BTCEUR'), false);
assert.match((await call('decisoes/anular', { id, motivo: 'engano' })).j.erro, /dependem desta compra/);
const venda = (await call('plano')).j.historico.find(d => d.tipo === 'venda').id;
assert.equal((await call('decisoes/anular', { id: venda, motivo: '' })).s, 400); assert.equal((await call('decisoes/anular', { id: venda, motivo: 'engano' })).s, 200); assert.equal((await call('decisoes/anular', { id: venda, motivo: 'engano' })).s, 400);
assert.equal((await call('decisoes/anular', { id, motivo: 'engano' })).s, 200);
await call('decisoes', { tipo: 'nao_operar', par: 'BTCEUR', justificacao: '=HYPERLINK("x")' });
const d = (await call('exportar/diario.csv')).j; assert.ok(d.includes(`"'=HYPERLINK(""x"")"`)); assert.ok(d.includes(';sim;engano'));

// Binance em baixo, análise parada e app acabada de publicar: a banca continua visível e há aviso
for (const x of [null, '{', '[]', '{"code":700}', '<html>']) { vivos = x; h = (await call('hoje')).j; assert.match(h.alertas.map(a => a.texto).join(), /Sem preços deste momento/); assert.ok(h.precos_de); }
vivos = null; assert.match((await call('simular?par=SOLEUR&montante=9')).j.risco.alertas.join(), /última análise/);
env = falsa({ base: { ...BASE, gerado: '2026-01-01T00:00:00Z' }, noticias: { ...NOT, falhas: ['Binance (anúncios oficiais): HTTPError'] } });
h = (await call('hoje')).j; assert.equal(h.criterios, null); assert.match(h.alertas[0].texto, /parada/); assert.ok(h.alertas.some(a => /vão sair da Binance/.test(a.texto)));
assert.equal((await call('simular?par=SOLEUR&montante=9')).j.estado, 'esperar');
env = falsa(); assert.equal((await call('saude', undefined, null)).s, 503); h = (await call('hoje')).j; assert.equal(h.banca.atual, 50); assert.equal((await call('mercado')).s, 503);  // sem limites próprios, o ponto de partida são 50 €

// --- bolsa, trading e conta de treino ---
const vela = { sinal: true, sair: false, maximo20: 98, minimo10: 92, dia: '2026-12-16' };
const acao = (base, x = {}, a = {}) => ({ par: base + '.EUR', base, classe: 'acoes', nome: 'Empresa ' + base, isin: 'XX0000000001', preco: 100, var24h: 0.01, dia: '2026-12-16', visto_em: new Date().toISOString(), avisos: [], delisting: false,
  filtros: { step: '0.0001', tick: '0.0001', min_qtd: '0', min_total: '1' }, ...x, analise: { estado: 'sem', motivos: [], risco: 'alto', queda: 0.1, media50: 95, fecho: 100, pior7: -0.1, guardar: { anos: 10, resultado: 2, por_ano: 0.11, pior_queda: -0.5 }, trading: vela, ...a } });
const T = { aprovada: true, ativos: 20, operacoes: 900, media: 0.013, media_cara: 0.007, acerto: 0.4, ganham: 14, batem_guardar: 1, anos: 10 };
const bolsa = (ms, trading = { acoes: T, etf: { ...T, aprovada: false }, cripto: null }) => falsa({ ...DADOS, base: { ...BASE, mercados: [...BASE.mercados, ...ms], trading } });
const MS = [acao('NVDA'), acao('SOL'), acao('VWCE', { classe: 'etf' }), acao('VELHA', { visto_em: '2026-01-01T00:00:00Z' })];  // SOL.EUR (bolsa) não é SOLEUR (cripto)
env = bolsa(MS); vivos = { BTCEUR: [10, 10], SOLEUR: [10, 10], 'NVDA.EUR': [1, 1] }; assert.equal((await call('limites', LIM)).s, 200);

// Comissão fixa: com 1 € por ordem, 20 € não compensam; sem comissão, o montante respeita a perda aceite
assert.equal(C.montantePorRisco(LIM, c0, 0.1, 'NVDA.EUR'), 0); assert.equal(C.montantePorRisco({ ...LIM, comissao_bolsa_eur: 0 }, c0, 0.1, 'NVDA.EUR'), 20); assert.equal(C.montantePorRisco({ ...LIM, comissao_bolsa_eur: 0 }, c0, 0.2, 'NVDA.EUR'), 10);
let tr = (await call('trading')).j; assert.deepEqual(tr.lista.map(x => x.par), ['NVDA.EUR', 'SOL.EUR']);  // classe reprovada e preço parado não dão sinal
assert.equal(tr.lista[0].compensa, false); assert.equal((await call('hoje')).j.sinais.length, 0);
assert.equal((await call('limites', { comissao_bolsa_eur: 0 })).s, 200); assert.equal((await call('limites', { comissao_bolsa_eur: 60 })).s, 400);
h = (await call('hoje')).j; assert.equal(h.sinais.length, 2); assert.equal(h.sinais[0].montante, 20); perto(h.sinais[0].stop, 90);  // o preço falso do telemóvel para a bolsa é ignorado
const nv = h.criterios.ativos.find(a => a.par === 'NVDA.EUR'); assert.equal(nv.estado, 'sem'); assert.equal(nv.montante, 20); assert.match(h.criterios.ativos.find(a => a.base === 'VELHA').motivos[0], /Sem preços recentes/);
assert.ok(!tr.ativos.some(a => ['VELHA.EUR', 'ADAEUR'].includes(a.par)));

// Simulação de uma ação: comissão à parte, sem diferença de preços inventada, guia com ISIN e sem CFD
s = (await call('simular?par=NVDA.EUR&montante=20')).j; perto(s.exposicao_total_eur, 20); perto(s.quantidade, 0.2); assert.equal(s.custos.spread_pct, null); assert.match(s.guia.join(), /XX0000000001.*CFD/);
await call('limites', { comissao_bolsa_eur: 1 }); s = (await call('simular?par=NVDA.EUR&montante=20')).j; perto(s.exposicao_total_eur, 20); perto(s.quantidade, 0.19); assert.match(s.risco.alertas[0], /Só em comissões perdes 2,00/);
assert.equal((await call('simular?par=VELHA.EUR&montante=20')).s, 400);

// Treino: preços reais, conta à parte, nunca mexe no plano
const antesTreino = JSON.stringify((await call('plano')).j.historico);
assert.equal((await call('treino', { acao: 'comprar', par: 'NVDA.EUR', montante: 20 })).s, 200); assert.equal((await call('treino', { acao: 'comprar', par: 'BTCEUR', montante: '10' })).s, 200);
let tn = (await call('trading')).j.treino; assert.equal(tn.posicoes.length, 2); perto(tn.banca, 100 - 2 - 0.08, 0.01); assert.equal((await call('trading', undefined, 'maçã:2')).j.treino.posicoes.length, 0);
assert.equal(JSON.stringify((await call('plano')).j.historico), antesTreino); assert.ok(!(await call('exportar/diario.csv')).j.includes('Treino'));
for (const x of [{ acao: 'comprar', par: 'NVDA.EUR', montante: 1 }, { acao: 'comprar', par: 'NVDA.EUR', montante: 99 }, { acao: 'comprar', par: 'VELHA.EUR', montante: 10 }, { acao: 'comprar', par: 'BTCEUR', montante: -5 }, { acao: 'vender', par: 'SOLEUR' }, { acao: 'x', par: 'BTCEUR' }, {}]) assert.equal((await call('treino', x)).s, 400, JSON.stringify(x));
vivos.BTCEUR = [12, 12]; assert.equal((await call('treino', { acao: 'vender', par: 'BTCEUR' })).s, 200);
tn = (await call('trading')).j.treino; assert.equal(tn.fechadas[0].base, 'BTC'); assert.ok(tn.fechadas[0].resultado > 1.8); assert.equal(tn.desempenho.vendas, 1);
await call('treino', { acao: 'recomecar' }); tn = (await call('trading')).j.treino; assert.equal(tn.banca, 100); assert.equal(JSON.stringify((await call('plano')).j.historico), antesTreino);

// Ação registada no plano: 1 € de comissão é aceite, o sinal de saída avisa, e a saída da Binance da cripto com a mesma sigla não
env = bolsa([acao('ADA', {}, { trading: { ...vela, sinal: false, sair: true } })]);
assert.equal((await call('decisoes', compra({ par: 'ADA.EUR', preco: '100', quantidade: '0,19', comissao_eur: '1', stop: '90' }))).s, 200);
h = (await call('hoje')).j; assert.ok(h.alertas.some(a => a.chave === 'minimo10:ADA')); assert.ok(!h.alertas.some(a => a.chave === 'media50:ADA'));
// IRS: na bolsa não há isenção aos 365 dias; parte do ganho deixa de contar depois de 2, 5 e 8 anos
const irsDe = venda => C.csvIrs([op('compra', 1, 10, '2016-03-01T10:00:00', { par: 'NVDA.EUR' }), op('venda', 1, 30, venda, { par: 'NVDA.EUR' })]).split('\r\n')[1];
assert.match(irsDe('2018-03-01T10:00:00'), /englobamento\)$/); assert.match(irsDe('2018-03-02T10:00:00'), /10 %/); assert.match(irsDe('2021-03-01T10:00:00'), /20 %/); assert.match(irsDe('2024-03-01T10:00:00'), /30 %/);

// --- robô: só dinheiro a fingir, uma compra por sinal, saída pelas regras ---
const dd = n => lisboaDia(n), lisboaDia = n => new Date(Date.parse(agora.slice(0, 10)) - n * 864e5).toISOString().slice(0, 10), meio = Date.parse(dd(0) + 'T11:00:00Z');
const sinal = { sinal: true, sair: false, maximo20: 98, minimo10: 92, dia: dd(1) }, fresca2 = { dia: dd(0), visto_em: new Date(meio - 6e5).toISOString() };
const btcSinal = moeda('BTC', { analise: { ...analise, queda: 0.1, trading: sinal } });
const mundo = (ms, trading) => { const e = bolsa(ms, trading); e.DB.s.prepare("update cripto_analise set valor=? where chave='base'").run(JSON.stringify({ ...BASE, mercados: [btcSinal, ...ms], trading })); return e; };
const muda = (ms, trading = { acoes: T, etf: T }) => env.DB.s.prepare("update cripto_analise set valor=? where chave='base'").run(JSON.stringify({ ...BASE, mercados: ms, trading }));
const N = a => acao('NVDA', fresca2, { trading: sinal, ...a }), PV = { BTCEUR: { bid: 10, ask: 10 } };
env = mundo([N(), acao('PARADA', { dia: dd(1) }, { trading: sinal }), acao('OURO', { ...fresca2, classe: 'materias' }, { trading: sinal })], { acoes: T, etf: { ...T, aprovada: false }, materias: { ...T, aprovada: false } });
assert.deepEqual((await call('trading')).j.robos, []);  // antes da primeira ronda
assert.deepEqual(await C.robo(env, PV, meio), ['comprar NVDA.EUR', 'comprar BTCEUR']);  // preço de ontem e classe reprovada não contam
assert.deepEqual(await C.robo(env, PV, meio), []);
vivos = { BTCEUR: [10, 10] }; let rb = (await call('trading')).j; assert.equal(rb.robos.length, 4); assert.equal(rb.nasdaq, null); assert.deepEqual(rb.dia, {}); assert.equal(rb.robos[0].posicoes[0].par, 'NVDA.EUR'); assert.ok(rb.robos[0].banca > 49.9 && rb.robos[0].banca < 50); assert.equal(rb.treino.posicoes.length, 0); assert.equal((await call('plano')).j.historico.length, 0);
muda([N({ trading: { ...sinal, sair: true } }), btcSinal]); assert.deepEqual(await C.robo(env, PV, meio), []);  // o fecho de ontem é anterior à compra: não conta
assert.deepEqual(await C.robo(env, {}, meio), []); assert.deepEqual(await C.robo(env, { BTCEUR: { bid: 8.9, ask: 9 } }, Date.parse(dd(0) + 'T03:00:00Z')), ['vender BTCEUR']);  // preço de saída, também de noite
assert.deepEqual(await C.robo(env, PV, meio), []);  // não volta a comprar com o mesmo sinal
muda([acao('NVDA', { ...fresca2, preco: 85 }, { trading: { ...sinal, sinal: false } }), btcSinal]); assert.deepEqual(await C.robo(env, PV, Date.parse(dd(0) + 'T20:00:00Z')), []);  // bolsa fechada
assert.deepEqual(await C.robo(env, PV, meio), ['vender NVDA.EUR']);
const feitos = await C.feitosRobo(env); assert.equal(feitos.length, 4); assert.ok(feitos.every(x => x.texto.startsWith('A fingir'))); assert.match(feitos.map(x => x.texto).join(), /vendeu BTC: perda de/);
muda(Array.from({ length: 9 }, (_, i) => acao('A' + i, fresca2, { trading: sinal }))); await C.robo(env, PV, meio); rb = (await call('trading')).j.robos[0]; const posto = rb.posicoes.reduce((a, x) => a + x.custo, 0); assert.ok(posto > 10 && posto <= 30, String(posto)); for (const x of rb.posicoes) assert.ok(x.custo >= 1 && x.custo - x.quantidade * x.stop <= 0.25, JSON.stringify(x));  // respeita o máximo investido
env.DB.s.prepare("update cripto_analise set valor=? where chave='base'").run(JSON.stringify({ ...BASE, gerado: '2026-01-01T00:00:00Z' })); assert.deepEqual(await C.robo(env, PV, meio), []);

// Moeda que na MEXC só se compra com USDT: o preço em euros já paga a troca nos dois sentidos, e o guia explica-a
env = falsa({ ...DADOS, base: { ...BASE, mercados: [{ ...BASE.mercados[3], mexc: 'SOLUSDT' }] } }); vivos = { SOLUSDT: [11, 11], EURUSDT: [1.1, 1.1] };
s = (await call('simular?par=SOLEUR&montante=8')).j; perto(s.preco_estimado, 10 * 1.0008); assert.match(s.guia.join(), /troca os euros por USDT.*SOL\/USDT/); assert.match(s.guia.join(), /\(SL\) \d+,\d % abaixo do preço de compra/); assert.ok(s.risco.cenarios[1].resultado_eur < 0);
vivos = { SOLUSDT: [11, 11] }; assert.match((await call('simular?par=SOLEUR&montante=8')).j.risco.alertas.join(), /última análise/);  // sem câmbio não inventa um preço
assert.deepEqual((await call('plano')).j.sugeridos, (await call('plano')).j.limites);

// Robô do Nasdaq: uma decisão por fecho de mês, com o dinheiro todo e sem preço de saída
{ const Q = (dentro, dia) => acao('SXRV', fresca2, { trading: { ...sinal, sinal: false }, mensal: { dentro, dia } }), dono = '#robo nasdaq', velho = dd(40), ontem = dd(1);
  env = falsa({ ...DADOS, base: { ...BASE, mercados: [Q(false, velho)] } }); assert.deepEqual(await C.robo(env, {}, meio), []);
  muda([Q(true, ontem)]); assert.deepEqual(await C.robo(env, {}, meio), ['comprar SXRV.EUR']); assert.deepEqual(await C.robo(env, {}, meio), []);
  const x = (await call('trading')).j, r = x.robos[2]; assert.equal(x.nasdaq.dentro, true); assert.ok(r.posicoes[0].custo > 49.9 && !r.posicoes[0].stop && !r.posicoes[0].sair);
  muda([Q(false, ontem)]); assert.deepEqual(await C.robo(env, {}, meio), []);  // o mesmo fecho de mês não conta duas vezes
  env.DB.s.prepare('update cripto_decisoes set data=? where dono=?').run(dd(3) + 'T10:00:00', dono); assert.deepEqual(await C.robo(env, {}, meio), ['vender SXRV.EUR']); }
// Robô da leitura do gráfico: um quarto da banca por ativo, põe a parte que a leitura pede, uma vez por dia, e vende por partes
{ const L = (base, peso, x = {}) => moeda(base, { analise: { ...analise, tendencia: { dia: dd(1), fecho: 10, forca: peso ? 3 : 0, prazos: 9, peso, entrar: 11, sair: peso ? 9 : null, sair_tudo: peso ? 8 : null, mudou: 0, sinais: [], ...x } } });
  const V = { BTCEUR: { bid: 10, ask: 10 }, ETHEUR: { bid: 10, ask: 10 } }, dono = '#robo tendencia', tem = async () => Object.fromEntries((await call('trading')).j.robos.find(r => r.nome === 'Leitura do gráfico').posicoes.map(p => [p.par, p.custo]));
  const ontem = () => env.DB.s.prepare("update cripto_decisoes set data=?||substr(data,11) where dono=? and data>=?").run(dd(1), dono, dd(0));
  env = falsa({ ...DADOS, base: { ...BASE, mercados: [L('BTC', 0.4), L('ETH', 0)] }, 'fechos:BTCEUR': [[dd(2), 9], [dd(1), 10], [dd(0), 12]] }); vivos = { BTCEUR: [10, 10], ETHEUR: [10, 10] };
  const x = (await call('leitura?par=BTCEUR')).j; assert.equal(x.forca, 3); assert.deepEqual(x.serie, [[dd(2), 9], [dd(1), 10]]);  // o dia por fechar não entra
  assert.equal((await call('leitura?par=XRPEUR')).s, 503); assert.equal((await call('leitura?par=%27')).s, 400); assert.equal((await call('trading')).j.leituras.length, 2);
  assert.deepEqual(await C.robo(env, {}, meio), []);  // sem preço ao vivo não negoceia
  assert.deepEqual(await C.robo(env, V, meio), ['comprar BTCEUR']); perto((await tem()).BTCEUR, 5, 0.02); assert.deepEqual(await C.robo(env, V, meio), []);
  ontem(); muda([L('BTC', 0.45), L('ETH', 0)]); assert.deepEqual(await C.robo(env, V, meio), []);  // diferença pequena: não gasta comissões
  muda([L('BTC', 0.1), L('ETH', 0.5)]); assert.deepEqual(await C.robo(env, V, meio), ['vender BTCEUR', 'comprar ETHEUR']); perto((await tem()).BTCEUR, 1.25, 0.05);
  muda([L('BTC', 0), L('ETH', 0.5)]); assert.deepEqual(await C.robo(env, V, meio), []);  // uma decisão por dia
  ontem(); assert.deepEqual(await C.robo(env, V, meio), ['vender BTCEUR']); assert.deepEqual(Object.keys(await tem()), ['ETHEUR']); }
// Dinheiro real: no máximo 5 €, só na leitura diária do Bitcoin; avisa uma vez por dia e deixa de avisar quando a ordem é registada
{ assert.equal(C.ajuste(0, 0, 1, 1), null); assert.equal(C.ajuste(0.8, 0, 1, 1), null); assert.deepEqual(C.ajuste(2.5, 0, 1, 1), { acao: 'comprar', montante: 2.5 }); assert.equal(C.ajuste(2.5, 2, 1, 1), null);
  assert.deepEqual(C.ajuste(1.5, 4, 1, 1), { acao: 'vender', montante: 2.5 }); assert.deepEqual(C.ajuste(0, 0.4, 1, 1), { acao: 'vender', tudo: true, montante: 0.4 }); assert.equal(C.ajuste(0.5, 0.9, 1, 1), null);
  const L = (peso, x = {}) => moeda('BTC', { analise: { ...analise, tendencia: { dia: dd(1), fecho: 10, forca: peso ? 5 : 0, prazos: 9, peso, entrar: 11, sair: 9, sair_tudo: peso ? 8 : null, mudou: 0, sinais: [], ...x } } });
  const real = async () => (await call('hoje')).j.alertas.filter(a => a.chave.startsWith('real:'));
  env = falsa({ ...DADOS, base: { ...BASE, mercados: [L(0.5), moeda('ETH', { analise: { ...analise, tendencia: L(1).analise.tendencia } })] } }); vivos = { BTCEUR: [10, 10], ETHEUR: [10, 10] };
  { const r = (await call('hoje')).j.real; assert.deepEqual(r.tokens.map(o => [o.par, o.custo]), [['SPYON/USDT', null], ['QQQON/USDT', null], ['IAUON/USDT', null]]); assert.ok(r.lista.every(o => o.preco === 10 && o.entrar === 11)); assert.deepEqual(r.ordens.map(o => o.acao + o.base + o.montante), ['comprarETH10']); assert.deepEqual(r.lista.map(o => [o.base, o.alvo]), [['ETH', 10], ['BTC', 0]]); }  // a mais forte primeiro, até ao máximo
  muda([L(0.5)]);
  let a = await real(); assert.equal(a.length, 1); assert.equal(a[0].chave, `real:comprar:BTC:${dd(1)}`); assert.match(a[0].texto, /^BTC, dinheiro real.*máximo 10 €.*comprar 5,00 €.*\(SL\) em 8,00 €.*não a envia/);
  { const r = (await call('hoje')).j.real; assert.equal(r.cambio, null); assert.equal(r.moeda, 'USDC'); }
  vivos = { BTCEUR: [10, 10], EURUSDT: [1.1, 1.1], USDCUSDT: [1, 1], SPYONUSDT: [100, 101] }; { const h = (await call('hoje')).j; perto(h.real.cambio, 1.1); perto(h.real.tokens[0].custo, 0.0116); assert.match(h.alertas.find(z => z.chave.startsWith('real:')).texto, /BTC \(na MEXC: BTC\/USDC\).*comprar 5,50 USDC.*\(SL\) em 8,80 USDC/); }
  vivos = { BTCEUR: [10, 10] };
  let x = (await call('leitura?par=BTCEUR')).j.real; assert.equal(x.acao, 'comprar'); perto(x.montante, 5); assert.equal((await call('leitura?par=ICPEUR')).s, 503);
  assert.equal((await call('decisoes', compra({ par: 'BTCEUR', preco: '10', quantidade: '0,5', stop: '8' }))).s, 200); assert.equal((await real()).length, 0);
  x = (await call('leitura?par=BTCEUR')).j.real; assert.equal(x.acao, undefined); perto(x.tens, 5);
  muda([L(0)]); a = await real(); assert.match(a[0].texto, /vender tudo/); assert.equal(a[0].chave, `real:vender:BTC:${dd(1)}`);
  muda([L(0.5, {}), ]); env.DB.s.prepare("update cripto_analise set valor=json_set(valor,'$.gerado','2026-01-01T00:00:00Z') where chave='base'").run(); assert.equal((await real()).length, 0); }  // análise parada: não manda ordens
// Leitura em minutos: vem do que o minutos.py gravou, e o robô dela aparece com os custos à parte
{ const v = { dia: meio, fecho: 10, forca: 2, prazos: 9, peso: 0.2, entrar: 11, sair: 9, sair_tudo: 8, mudou: 0, sinais: [], serie: [[meio, 10]] }, btc = moeda('BTC', { analise: { ...analise, tendencia: { ...v, dia: dd(1), forca: 0 } } });
  env = falsa({ ...DADOS, base: { ...BASE, mercados: [btc] }, robo: { desde: dd(1), visto: agora }, 'min:BTCEUR': { '15m': v }, robo_min: { desde: meio, visto: meio, banca: 49.5, inicial: 50, vendas: 1, ganhas: 0, ordens: 7, custos: 0.2, ops: [{ par: 'SXRV.EUR', abriu: meio, fechou: meio, resultado: -0.3 }], contas: { BTCEUR: { valor: 12, parte: 0.5 }, ETHEUR: { valor: 12, parte: 0 } } } });
  const x = (await call('leitura?par=BTCEUR&escala=15m')).j; assert.equal(x.forca, 2); assert.equal(x.dia_forca, 0); assert.equal(x.serie.length, 1);
  assert.equal((await call('leitura?par=BTCEUR&escala=5m')).s, 503); assert.equal((await call('leitura?par=BTCEUR&escala=2m')).s, 400);
  const r = (await call('trading')).j.robos.at(-1); assert.equal(r.minutos, true); assert.equal(r.custos, 0.2); assert.deepEqual(r.dentro, [{ par: 'BTCEUR', base: 'BTC', valor: 6 }]); assert.equal(r.fechadas[0].base, 'SXRV'); }
// Robô TCT: só se mostra o que a análise registou, e avisa quando fecha
{ const op = { lado: -1, abriu: meio - 72e5, entrada: 25000, saida: 25050, alvo: 24900, risco: 0.25, fechou: meio - 36e5, preco: 25050, resultado: -0.275 };
  env = falsa({ ...DADOS, robo: { desde: dd(1), visto: agora }, tct: { desde: meio - 864e5, visto: meio, banca: 49.725, inicial: 50, vendas: 1, ganhas: 0, ops: [op], aberta: { ...op, lado: 1, saida: 24950, alvo: 25100 }, preco: 25010 } });
  const r = (await call('trading')).j.robos.at(-1); assert.equal(r.nome, 'Nasdaq TCT'); assert.equal(r.fechadas[0].resultado, -0.28); assert.equal(r.aberta.preco, 25010); assert.equal(r.desempenho.vendas, 1);
  assert.match((await C.feitosRobo(env, meio))[0].texto, /descida com perda de 0,2[78] €/); assert.equal((await C.feitosRobo(env, meio + 3 * 864e5)).length, 0); }
// A D1 recusa às vezes um pedido válido (401): tenta de novo, mas não para sempre
{ let n = 0; const recusa = k => { n = 0; globalThis.fetch = async u => ++n <= k ? new Response('', { status: 401 }) : Response.json({ result: u.includes('?name=') ? [{ name: 'bigodds', uuid: 'x' }] : [{ results: [{ a: 1 }] }] }); };
  recusa(2); assert.deepEqual(await (await d1('t', 'c', 0)).prepare('x').first(), { a: 1 }); recusa(9); await assert.rejects(d1('t', 'c', 0), /D1 401/); assert.equal(n, 3); globalThis.fetch = mexc; }

// --- avisos no telemóvel ---
const DIA = 864e5, as = (dia, hora) => Date.parse(`2026-12-${dia}T${hora}:00Z`);  // no inverno, Lisboa = UTC
const fresca = () => falsa(DADOS, { 'ntfy:Dário': { ativo: true, topic: 'bigodds-abc' }, 'ntfy:Ana': { ativo: false, topic: 'bigodds-xyz' } });
env = fresca(); vivos = { BTCEUR: [10, 10] };
assert.deepEqual((await call('avisos')).j, { ativo: false, canal: null, do_bigodds: false, por_confirmar: false }); assert.equal((await call('avisos', undefined, 'errada')).s, 401);
let av = (await call('avisos', { ativo: true })).j; assert.equal(av.canal, 'bigodds-abc'); assert.ok(av.ativo && av.do_bigodds && av.por_confirmar);  // reaproveita o do Bigodds
av = (await call('avisos', { ativo: true }, 'maçã:2')).j; assert.match(av.canal, /^crypto-mentor-[a-z2-7]{16}$/); assert.ok(av.ativo && !av.do_bigodds);
await call('avisos', { ativo: false }, 'maçã:2'); assert.equal((await call('avisos', undefined, 'maçã:2')).j.canal, av.canal);  // ao voltar a ligar, o canal é o mesmo
assert.equal((await call('avisos', { ativo: 'sim' }, 'maçã:2')).j.ativo, false);

await call('decisoes', compra({ data: diasAntes(5) }));  // sai aos 9
let saiu = []; const enviar = async (canal, a) => { saiu.push([canal, a.chave, a.texto]); }, P = bid => ({ BTCEUR: { bid, ask: bid }, SOLEUR: { bid: 10, ask: 10 } });
const ronda = async (bid, t, e = enviar) => { saiu = []; const r = await avisar(env, P(bid), e, t); return [r, saiu.map(x => x[1]).sort().join()]; };
const falha = async () => { throw new Error('ntfy 500'); };
assert.equal((await ronda(12, as(17, '02:55'), falha))[0].falhas, 1); assert.ok((await call('avisos')).j.por_confirmar);  // o teste não seguiu: repete
assert.equal((await ronda(12, as(17, '03:00')))[1], 'teste'); assert.equal((await call('avisos', { ativo: true })).j.por_confirmar, false);  // carregar outra vez não apaga o que já foi avisado
assert.equal((await ronda(12, as(17, '03:05')))[1], '');  // de noite, o que não é urgente espera
assert.equal((await ronda(12, as(17, '09:00')))[1], 'regras:SOL'); assert.ok(saiu.every(x => x[0] === 'bigodds-abc'));
assert.equal((await ronda(12, as(17, '09:05')))[1], '');  // não repete
assert.equal((await ronda(9.2, as(17, '09:10')))[1], 'perto:BTC');
assert.deepEqual((await ronda(8.9, as(17, '23:00'), falha))[0], { contas: 1, enviados: 0, falhas: 1 });  // falhou: tenta na ronda seguinte
assert.equal((await ronda(8.9, as(17, '23:05')))[1], 'saida:BTC'); assert.ok(!/0,0|quantidade|1 BTC/.test(saiu[0][2]));  // urgente segue de noite, sem dizer quanto tens
assert.equal((await ronda(9.1, as(17, '23:10')))[1], ''); assert.equal((await ronda(8.9, as(17, '23:15')))[1], '');  // a oscilar à volta do preço não enche o telemóvel
assert.equal((await ronda(8.9, as(18, '23:10')))[1], 'saida:BTC');  // continua abaixo um dia depois: lembra
assert.equal((await ronda(12, as(25, '10:00')))[1], 'regras:SOL');  // situação nova depois de dias sem ela
env.DB.s.exec("update cripto_avisos set ativo=1 where dono='Ana'"); env.DB.s.exec("insert into cripto_decisoes(dono,data,tipo,par,quantidade,preco,comissao_eur) values('Ana','2026-12-01T10:00:00','venda','BTCEUR',1,1,0)");
assert.equal((await ronda(8.9, as(26, '10:00')))[1], 'saida:BTC,teste');  assert.equal((await avisar(env, P(12), enviar, as(26, '10:05'))).falhas, 1);  // conta com dados estragados não trava a outra
await call('avisos', { ativo: false }); env.DB.s.exec("update cripto_avisos set ativo=0"); assert.equal((await ronda(5, as(28, '10:00')))[0].contas, 0);
assert.equal(C.avisosNovos({ alertas: [], bloqueios: [], robo: feitos }, {}, as(17, '12:00'), 12).novos.length, 4); assert.equal(C.avisosNovos({ alertas: [], bloqueios: [], robo: feitos }, {}, as(17, '23:00'), 23).novos.length, 0);
let pedido; globalThis.fetch = async (u, o) => { pedido = [u, JSON.parse(o.body)]; return new Response('', { status: 429 }); };
await assert.rejects(enviarAviso('c', { titulo: 'T', texto: 'x', urgente: true }), /429/); assert.equal(pedido[0], 'https://ntfy.sh'); assert.equal(pedido[1].priority, 5);

// O código do servidor não faz pedidos a ninguém; o do telemóvel só lê preços públicos, sem chaves
const codigo = readFileSync(new URL('core.js', import.meta.url), 'utf8'); assert.equal(codigo.match(/fetch\(/g).length, 1); assert.ok(!/X-MBX|X-MEXC|apiKey|signature|\/order/i.test(codigo)); const av2 = readFileSync(new URL('avisar.mjs', import.meta.url), 'utf8'); assert.ok(!/X-MBX|signature|\/order|apiKey/i.test(av2)); assert.equal(av2.match(/https:\/\/[\w.-]+/g).filter(u => !/^https:\/\/(ntfy\.sh|api\.cloudflare\.com|crypto-mentor\.pages\.dev)$/.test(u)).length, 0);
const app = readFileSync(new URL('web/app.js', import.meta.url), 'utf8'); assert.ok(!/fetch\(['"`]http|binance\.vision|x-precos/.test(app)); assert.ok(!/X-MBX|signature|\/order/.test(app));
console.log('core: tudo certo');
