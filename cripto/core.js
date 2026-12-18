// Crypto Mentor na Cloudflare: o plano de cada pessoa e a análise publicada pelo GitHub, tudo na D1. O único pedido
// que faz para fora é a leitura dos preços públicos da MEXC. Os avisos saem do GitHub (avisar.mjs), porque o ntfy.sh (429) recusa pedidos da Cloudflare.
// Modo manual assistido: não existe aqui código que envie ordens, nem chave nenhuma de plataforma.
// Plano grátis: 10 ms de CPU por pedido, por isso a análise pesada corre no GitHub (sync.py).
import { accounts } from '../cloud/worker-core.js';
import LICOES from './licoes.json' with { type: 'json' };

export const SCHEMA = [
  `create table if not exists cripto_decisoes(id integer primary key, dono text not null, data text, tipo text, par text, quantidade real,
    preco real, comissao_eur real, justificacao text, simulacao text, alertas text, stop real, anulada integer not null default 0,
    motivo_anulacao text, registado_em text)`,
  `create table if not exists cripto_config(dono text not null, chave text, valor real, primary key(dono, chave))`,
  `create table if not exists cripto_licoes(dono text not null, id text, concluida_em text, primary key(dono, id))`,
  `create table if not exists cripto_analise(chave text primary key, valor text)`,
  `create table if not exists cripto_avisos(dono text primary key, ativo integer not null default 0, canal text, vistos text)`,
];

const TETO_CAPITAL = 100;  // capital inicial máximo definido pelo utilizador; subir exige mudar o código
// Ponto de partida: 50 € na MEXC. Cada pessoa pode mudar os seus em Plano.
const LIMITES = { capital_inicial: 50, max_por_operacao: 10, exposicao_max: 30, perda_max_por_operacao: 1, perda_max_mensal: 5,
                  max_operacoes_semana: 3, comissao_pct: 0.05, comissao_bolsa_eur: 1 };
const NOMES_LIMITES = { capital_inicial: 'O capital inicial', max_por_operacao: 'O máximo por compra', exposicao_max: 'O máximo investido',
  perda_max_por_operacao: 'A perda máxima por compra', perda_max_mensal: 'A perda máxima por mês', max_operacoes_semana: 'O número de operações', comissao_pct: 'A comissão da cripto', comissao_bolsa_eur: 'A comissão da bolsa' };
export const MODOS = {
  manual: { nome: 'Manual assistido', descricao: 'Análise, simulação e registo. Todas as ordens são colocadas por ti na tua plataforma.' },
  semiautomatico: { nome: 'Semiautomático', descricao: 'A aplicação prepara propostas; cada uma só segue após confirmação individual.' },
  automatico: { nome: 'Automático', descricao: 'Estratégias documentadas a correr dentro de limites. Desativado por defeito.' },
};
const TREINO = ' #treino';  // a conta de treino é outro dono: nunca se mistura com o plano real
// Robôs: compram e vendem sozinhos, só com dinheiro a fingir, na mesma tabela e com donos próprios. Na cripto pagam os preços reais de compra
// e de venda da MEXC e 0,05 %; na bolsa meio cêntimo por ordem, cerca de 0,2 % das compras de 2 a 3 € que fazem, como no teste do histórico. O da cripto é uma experiência: ali a estratégia reprovou no teste.
const ROBOS = [{ dono: '#robo bolsa', nome: 'Ações e fundos', classes: ['acoes', 'etf'], so_aprovadas: true }, { dono: '#robo cripto', nome: 'Cripto', classes: ['cripto'], so_aprovadas: false },
  { dono: '#robo nasdaq', nome: 'Nasdaq', mensal: true },  // um só gráfico, uma decisão por mês, com o dinheiro todo (ver mensal em bolsa.py)
  { dono: '#robo tendencia', nome: 'Leitura do gráfico', leitura: ['BTCEUR', 'ETHEUR', 'SXRV.EUR', 'VWCE.EUR'] }];  // um quarto da banca para cada, uma decisão por dia (ver tendencia.py)
// Arriscam 0,5 % da banca por operação (pedido a 17/12/2026). As compras ficam perto de 1 €, o mínimo da MEXC: com dinheiro real, uma posição
// que caísse abaixo disso podia não se conseguir vender.
const LIM_ROBO = { ...LIMITES, perda_max_por_operacao: LIMITES.capital_inicial * 0.005, minimo_ordem: 1, max_operacoes_semana: 10, comissao_bolsa_eur: 0.005 };
// Dinheiro real (pedido a 18/12/2026; começou em 5 € e ele subiu para 10 € no mesmo dia): no máximo 10 € ao todo, na leitura diária das 8 moedas que entraram no teste. A app diz as ordens; quem as põe na MEXC é sempre a pessoa.
const REAL = { pares: ['BTCEUR', 'ETHEUR', 'XRPEUR', 'SOLEUR', 'BNBEUR', 'ADAEUR', 'LTCEUR', 'TRXEUR'], maximo: 10, minimo: 1, moeda: 'USDC' };  // na MEXC o dinheiro dele está em USDC (visto a 18/12/2026); as 8 moedas têm par em USDC
const TROCA = 0.0008;  // comissão da MEXC no par EUR/USDT (ver mercado.py)
const CUSTO_TRADING = 0.001;  // comissão máxima, por ordem, com que a estratégia de trading passou no teste (ver bolsa.py)
const RISCO_DIA = 0.01;  // da banca, se o dia correr contra ti o movimento típico
const MINIMO_ORDEM = 2, DIAS = 864e5, HORAS_VALIDA = 12;

const mau = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
export const eur = (x, casas) => {
  const d = casas ?? (Math.abs(x) >= 1 || x === 0 ? 2 : Math.abs(x) >= 0.01 ? 4 : 8);  // moedas baratas precisam de mais casas
  return x.toLocaleString('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' €';
};
const soma = xs => xs.reduce((a, b) => a + b, 0);
const r2 = x => Math.round(x * 100) / 100;
const lisboa = t => new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Lisbon' }).replace(' ', 'T');  // AAAA-MM-DDTHH:MM:SS
const dias = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DIAS);
const mais = (dia, n) => new Date(Date.parse(dia) + n * DIAS).toISOString().slice(0, 10);

// BTCEUR é cripto; NVDA.EUR é da bolsa (ações, ETF, matérias-primas). O ponto evita confundir siglas iguais.
const eCripto = par => !par.includes('.');
export const sigla = par => par.replace(/\.?EUR$/, '');
// Comissão de uma ordem: percentagem na cripto, valor fixo na corretora de bolsa.
const comissao = (lim, par, valor) => eCripto(par) ? valor * lim.comissao_pct / 100 : Math.min(valor, lim.comissao_bolsa_eur);

function validarPar(par) {
  if (!/^[A-Z0-9]{1,15}\.?EUR$/.test(par)) mau('Não conheço esse ativo: escolhe-o na lista.');
  const base = sigla(par);
  if (eCripto(par) && !['JUP', 'SYRUP'].includes(base) && /.(UP|DOWN|BULL|BEAR)$/.test(base)) mau(`${par} é um token alavancado: proibido nesta fase.`);
}
function numero(v, nome, obrigatorio = true) {
  if (v === undefined || v === null || v === '') return obrigatorio ? mau(`Falta ${nome}.`) : null;
  const t = String(v).trim();
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t) && typeof v === 'string') mau(`«${t}» é ambíguo: escreve sem pontos nos milhares e com vírgula nos decimais (ex.: 42406,50).`);
  const n = typeof v === 'boolean' ? NaN : Number(t.replace(',', '.'));
  return Number.isFinite(n) && t !== '' ? n : mau(`Confirma ${nome}: tem de ser um número.`);
}

// ---------- contas do plano (sem rede, testadas em test-core.mjs) ----------

// Lotes por ordem de compra (FIFO, o método do IRS). Falha se alguma venda for maior do que o que havia nessa data.
export function fifo(decs) {
  const lotes = {}, vendas = [];
  for (const d of decs) {
    if (d.tipo === 'compra') (lotes[d.par] ||= []).push({ quantidade: d.quantidade, data: d.data, stop: d.stop,
      custo_unit: (d.quantidade * d.preco + d.comissao_eur) / d.quantidade });
    if (d.tipo !== 'venda') continue;
    const fila = lotes[d.par] || [], partes = [], receita = d.quantidade * d.preco - d.comissao_eur;
    let falta = d.quantidade;
    while (falta > 1e-12 && fila.length) {
      const l = fila[0], q = Math.min(falta, l.quantidade);
      partes.push({ quantidade: q, data_compra: l.data, custo: q * l.custo_unit, receita: receita * q / d.quantidade, stop: l.stop, dias: dias(l.data, d.data) });
      l.quantidade -= q; falta -= q;
      if (l.quantidade <= 1e-12) fila.shift();
    }
    if (falta > 1e-9) mau(`Em ${d.data.slice(0, 10)} venderias ${String(d.quantidade).replace('.', ',')} ${sigla(d.par)} sem os ter comprado antes.`);
    const custo = soma(partes.map(p => p.custo));
    vendas.push({ data: d.data, par: d.par, preco: d.preco, resultado: receita - custo, partes });
  }
  return { lotes: Object.fromEntries(Object.entries(lotes).filter(([, f]) => f.length)), vendas };
}

export function carteira(decs, agora) {
  const { lotes, vendas } = fifo(decs), abertas = {}, mes = agora.slice(0, 7);
  for (const [par, f] of Object.entries(lotes)) {
    const stops = f.map(l => l.stop).filter(Boolean);
    abertas[par] = { quantidade: soma(f.map(l => l.quantidade)), custo: soma(f.map(l => l.quantidade * l.custo_unit)),
                     stop: stops.length ? Math.max(...stops) : null, desde: f[0].data };
  }
  const desde = new Date(Date.parse(agora + 'Z') - 7 * DIAS).toISOString().slice(0, 19);  // agora já é a hora de Lisboa
  return { abertas, vendas, realizado: r2(soma(vendas.map(v => v.resultado))), investido: soma(Object.values(abertas).map(p => p.custo)),
           perdas_mes: r2(-soma(vendas.filter(v => v.data.startsWith(mes) && v.resultado < 0).map(v => v.resultado))),
           operacoes_7d: decs.filter(d => d.tipo !== 'nao_operar' && d.data >= desde).length };
}

// Limites que uma compra deste montante ultrapassaria. É a verificação que os modos futuros terão de passar antes de enviar.
export function verificarLimites(lim, c, montante) {
  const livre = lim.capital_inicial + c.realizado - c.investido, f = [];
  if (montante > lim.max_por_operacao) f.push(`Passa o máximo por compra (${eur(lim.max_por_operacao)}).`);
  if (c.investido + montante > lim.exposicao_max) f.push(`O total investido passaria de ${eur(lim.exposicao_max)} (já tens ${eur(c.investido)}).`);
  if (montante > livre) f.push(`É mais do que o dinheiro por investir (${eur(livre)}).`);
  if (c.perdas_mes >= lim.perda_max_mensal) f.push(`Chegaste à perda máxima do mês (${eur(c.perdas_mes)} de ${eur(lim.perda_max_mensal)}). Pausa até ao próximo mês.`);
  if (c.operacoes_7d >= lim.max_operacoes_semana) f.push(`Já fizeste ${c.operacoes_7d} operações nos últimos 7 dias. Mais operações não significam mais lucro.`);
  return f;
}
// A perda aceite encolhe quando a banca encolhe e nunca passa do limite definido.
export const perdaAceite = (lim, c) => Math.max(0, Math.min(1, (lim.capital_inicial + c.realizado) / lim.capital_inicial) * lim.perda_max_por_operacao);
// Quanto pôr para que uma descida forte, com comissões, custe no máximo a perda aceite.
export function montantePorRisco(lim, c, queda, par, ...tetos) {
  const aceite = perdaAceite(lim, c);
  const m = Math.min(eCripto(par) ? aceite / (queda + 2 * lim.comissao_pct / 100) : Math.max(0, aceite - 2 * lim.comissao_bolsa_eur) / Math.max(queda, 0.001), lim.max_por_operacao, lim.exposicao_max - c.investido,
                     lim.capital_inicial + c.realizado - c.investido, ...tetos);
  return m >= (lim.minimo_ordem || MINIMO_ORDEM) ? Math.floor(m * 100) / 100 : 0;
}
export function arredondarAbaixo(x, passo) {
  const casas = (String(passo).replace(/0+$/, '').split('.')[1] || '').length;
  return Number((Math.floor(x / Number(passo) + 1e-9) * Number(passo)).toFixed(casas));
}

function desempenho(decs, vendas) {
  const g = vendas.filter(v => v.resultado > 0), p = vendas.filter(v => v.resultado <= 0), med = xs => xs.length ? soma(xs.map(v => v.resultado)) / xs.length : null;
  return { vendas: vendas.length, taxa_acerto: vendas.length ? g.length / vendas.length : null, ganho_medio: med(g), perda_media: med(p), expectativa: med(vendas),
           comissoes_pagas: soma(decs.map(d => d.comissao_eur || 0)), nao_operar: decs.filter(d => d.tipo === 'nao_operar').length,
           vendas_abaixo_do_stop: vendas.flatMap(v => v.partes.filter(x => x.stop && v.preco < x.stop * 0.98)).length };
}

// Valor da banca no fim de cada dia. velas: {par: {dia: fecho}}. Sem cotação usa o preço da compra, em vez de inventar.
export function evolucao(lim, decs, velas, hoje) {
  decs = decs.filter(d => d.tipo !== 'nao_operar');
  if (!decs.length) return [{ data: hoje, valor: lim.capital_inicial }];
  const inicio = [decs[0].data.slice(0, 10), mais(hoje, -998)].sort()[1];
  const ultimo = {}, qtds = {}, serie = [{ data: mais(inicio, -1), valor: lim.capital_inicial }];
  let livre = lim.capital_inicial, k = 0;
  for (let dia = inicio; dia <= hoje; dia = mais(dia, 1)) {
    for (; k < decs.length && decs[k].data.slice(0, 10) <= dia; k++) {
      const d = decs[k], s = d.tipo === 'compra' ? 1 : -1;
      livre -= s * d.quantidade * d.preco + d.comissao_eur;
      qtds[d.par] = (qtds[d.par] || 0) + s * d.quantidade;
      ultimo[d.par] ??= d.preco;
    }
    let v = livre;
    for (const par in qtds) { ultimo[par] = velas[par]?.[dia] ?? ultimo[par]; const x = qtds[par] * ultimo[par]; if (x > 1e-9) v += x - comissao(lim, par, x); }
    serie.push({ data: dia, valor: r2(v) });
  }
  return serie;
}

export function periodico(fechos, montante, semanas, custo, passo = 7) {  // passo: 7 dias na cripto, 5 de bolsa
  let qtd = 0, pior = 0;
  const serie = [];
  for (let s = 0; s < semanas; s++) {
    qtd += (montante - custo(montante)) / fechos[s * passo];
    const investido = montante * (s + 1), bruto = qtd * fechos[s * passo], valor = bruto - custo(bruto);
    pior = Math.min(pior, valor - investido);
    serie.push({ semana: s + 1, investido, valor: r2(valor) });
  }
  const total = montante * semanas, final = fechos.at(-1), vende = x => x - custo(x), aos = vende(qtd * final), uma = vende((total - custo(total)) / fechos[0] * final);
  return { investido: total, compras: semanas, periodico: { valor_final: r2(aos), resultado: r2(aos - total), pior_momento: r2(Math.min(pior, aos - total)) },
           de_uma_vez: { valor_final: r2(uma), resultado: r2(uma - total) }, serie,
           nota: 'Resultados passados não garantem resultados futuros. Serve para perceber o efeito do momento de entrada e dos custos.' };
}

// ---------- dados ----------

// O que falta comprar ou vender para ter `alvo` euros, tendo `tem`. Diferenças até `margem` não valem a comissão; abaixo de `minimo` a ordem não passa.
export function ajuste(alvo, tem, margem, minimo) {
  const falta = alvo - tem;
  if ((alvo > 0 || !tem) && Math.abs(falta) <= margem) return null;
  if (falta > 0) return falta >= minimo ? { acao: 'comprar', montante: falta } : null;
  if (alvo < minimo) return { acao: 'vender', tudo: true, montante: tem };
  return -falta >= minimo ? { acao: 'vender', montante: -falta } : null;
}
// Fundos em token na MEXC (Ondo). Teste a 18/12/2026 no fundo verdadeiro, com dividendos, em todo o histórico (anos): a leitura diária rende
// menos do que guardar (barata: 0,05 % por ordem) e, com a diferença entre comprar e vender medida nesse dia nos tokens (cara), quase nada.
// Por isso a app mostra o custo do momento e o teste, mas não dá ordens neles. Valores em % por ano.
const TOKENS = [{ par: 'SPYONUSDT', nome: 'EUA, 500 maiores (S&P 500)', anos: 32, cara: 0.5, barata: 4.4, guardar: 10.9 },
  { par: 'QQQONUSDT', nome: 'Tecnologia EUA (Nasdaq 100)', anos: 26, cara: 0.6, barata: 4.6, guardar: 8.6 },
  { par: 'IAUONUSDT', nome: 'Ouro', anos: 20, cara: 0, barata: 5.3, guardar: 8.8 }];
const COMISSAO_TOKEN = 0.0008;  // comissão de quem compra ou vende a mercado nestes pares, lida na MEXC a 18/12/2026
// O que a leitura diária pede para o dinheiro real em cada moeda, pelo que a pessoa registou no Plano. As que sobem com mais força são servidas
// primeiro, até ao máximo. null sem análise fresca. shortcut: a escolha «as mais fortes primeiro» não foi testada à parte; rever se o máximo subir.
function ordensReais(b, c, vivos) {
  if (!b || b.velha) return null;
  const L = livros(b, REAL.pares, vivos).p;
  let resta = REAL.maximo;
  const lista = b.mercados.filter(m => REAL.pares.includes(m.par) && m.analise.tendencia && !m.velho && L[m.par]?.bid > 0)
    .sort((x, y) => y.analise.tendencia.forca - x.analise.tendencia.forca || y.analise.tendencia.peso - x.analise.tendencia.peso).map(m => {
      const t = m.analise.tendencia, tens = (c.abertas[m.par]?.quantidade || 0) * L[m.par].bid, alvo = Math.min(t.peso * REAL.maximo, resta);
      resta -= alvo;
      return { ...ajuste(alvo, tens, REAL.minimo, REAL.minimo), par: m.par, base: m.base, mexc: m.mexc || m.par, alvo, tens, qtd: c.abertas[m.par]?.quantidade || 0, custo: c.abertas[m.par]?.custo || 0, dia: t.dia, forca: t.forca, prazos: t.prazos, sl: t.sair_tudo, preco: L[m.par].ask, entrar: t.entrar, pedia: t.peso * REAL.maximo };
    });
  const tokens = TOKENS.map(t => { const l = vivos?.[t.par]; return { ...t, par: t.par.replace('USDT', '/USDT'), preco: l?.ask || null, custo: l?.bid > 0 && l.ask > 0 ? l.ask / l.bid - 1 + 2 * COMISSAO_TOKEN : null }; });
  // Quantos USDC vale 1 € agora; sem preços do momento fica null e a app mostra só euros.
  const e = vivos?.EURUSDT, u = vivos?.USDCUSDT, cambio = e?.bid > 0 && u?.bid > 0 ? (e.bid + e.ask) / (u.bid + u.ask) : null;
  return { maximo: REAL.maximo, moeda: REAL.moeda, cambio, realizado: c.realizado || 0, tokens, lista, ordens: lista.filter(o => o.acao).sort((x, y) => (x.acao === 'comprar') - (y.acao === 'comprar')) };  // primeiro vender, depois comprar
}
const emMoeda = (v, c, casas) => c ? `${(v * c).toLocaleString('pt-PT', { minimumFractionDigits: casas, maximumFractionDigits: casas })} ${REAL.moeda}` : eur(v, casas);
const textoReal = (o, c) => `${o.base}${c ? ` (na MEXC: ${o.base}/${REAL.moeda})` : ''}, dinheiro real (máximo ${eur(REAL.maximo, 0)} ao todo): ` + (o.acao === 'comprar' ? `comprar ${emMoeda(o.montante, c, 2)} e marcar a venda automática (SL) em ${emMoeda(o.sl, c, o.sl < 1 ? 4 : 2)}.`
  : o.tudo ? 'vender tudo.' : `vender cerca de ${emMoeda(o.montante, c, 2)}.`) + ' A ordem é tua: a app não a envia. Vê os passos em Hoje.';
// Análise publicada pelo sync.py: 'base', 'noticias', 'oportunidades' e 'fechos:PAR' ([[dia, fecho], ...]).
async function analise(env, ...chaves) {
  const r = await env.DB.prepare(`select chave, valor from cripto_analise where chave in (${chaves.map(() => '?').join(',') || 'null'})`).bind(...chaves).all();
  const a = Object.fromEntries(r.results.map(x => [x.chave, JSON.parse(x.valor)]));
  const velho = t => !(Date.now() - Date.parse(t) <= HORAS_VALIDA * 36e5);
  if (a.base) {
    a.base.velha = velho(a.base.gerado);  // análise parada: não serve para decidir
    for (const m of a.base.mercados) m.velho = !!m.visto_em && velho(m.visto_em);  // a bolsa tem fonte própria, que pode falhar sozinha
  }
  return a;
}
// Preços do momento na MEXC, pelo nome que os pares têm lá. Pede sempre todos, para não revelar que moedas alguém tem.
export async function precosMexc() {
  const r = await fetch('https://api.mexc.com/api/v3/ticker/bookTicker', { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('MEXC ' + r.status);
  return Object.fromEntries((await r.json()).filter(x => /(EUR|USDT)$/.test(x.symbol)).map(x => [x.symbol, { bid: Number(x.bidPrice) || 0, ask: Number(x.askPrice) || 0 }]));
}
// Preço de uma moeda na MEXC, em euros. Sem par em euros passa por USDT, e o preço já inclui a troca nos dois sentidos.
function naMexc(m, vivos) {
  const l = vivos[m.mexc], e = vivos.EURUSDT;
  if (!l || !m.mexc.endsWith('USDT')) return l;
  return e?.bid > 0 && e.ask > 0 ? { bid: l.bid / e.ask * (1 - TROCA), ask: l.ask / e.bid * (1 + TROCA) } : undefined;
}
// Se faltar algum preço do momento, usa o da última análise, e a app diz de que horas é.
function livros(base, pares, vivos) {
  const p = {};
  let de = null;
  for (const m of base?.mercados || []) if (pares.includes(m.par)) {
    if (m.velho) continue;
    const l = eCripto(m.par) && naMexc(m, vivos);
    if (l) p[m.par] = l;
    else { p[m.par] = { bid: m.preco, ask: m.preco }; if (eCripto(m.par)) de = base.gerado; }  // os da bolsa são sempre os da análise
  }
  return { de, p };
}

async function ler(env, dono) {
  const [d, l] = await Promise.all([
    env.DB.prepare('select * from cripto_decisoes where dono=? order by data, id').bind(dono).all(),
    env.DB.prepare('select chave, valor from cripto_config where dono=?').bind(dono.replace(TREINO, '')).all()]);  // o treino usa os teus limites
  const todas = d.results, decs = todas.filter(x => !x.anulada), agora = lisboa(Date.now());
  const lim = dono.startsWith('#robo') ? LIM_ROBO : { ...LIMITES, ...Object.fromEntries(l.results.map(x => [x.chave, x.valor])) };
  return { todas, decs, lim, agora, c: carteira(decs, agora), versao: todas.length + todas.filter(x => x.anulada).length };
}
function novidades(n, meus) {
  const itens = (n?.itens || []).map(i => {
    const teus = meus.filter(b => i.ativos.includes(b) || i.pares.some(p => p.split('/')[0] === b));
    return { ...i, teus_ativos: teus, grave: i.importancia === 'alta', importancia: teus.length && i.importancia === 'media' ? 'alta' : i.importancia };
  });
  const ordem = { alta: 0, media: 1, baixa: 2 };
  return { itens: itens.sort((a, b) => ordem[a.importancia] - ordem[b.importancia]), falhas: n ? n.falhas : ['Notícias'], nota: n?.nota || '' };
}

async function estadoPlano(env, dono, b, e, vivos) {
  const { lim, c, decs, todas } = e, pares = Object.keys(c.abertas), L = livros(b, pares, vivos), sem = [];
  let aberto = 0;
  const posicoes = pares.map(par => {
    const p = { par, nome: b?.mercados.find(m => m.par === par)?.nome, ...c.abertas[par] }, bid = L.p[par]?.bid;
    if (!(bid > 0)) { sem.push(sigla(par)); return p; }  // um ativo sem preço não pode esconder as outras
    const bruto = p.quantidade * bid, valor = bruto - comissao(lim, par, bruto);
    aberto += valor - p.custo;
    return { ...p, preco_atual: bid, valor_liquido: valor, resultado_eur: valor - p.custo };
  });
  const erros = [];
  if (sem.length) erros.push(`Sem preço atual para ${sem.join(', ')}: conta pelo que pagaste e o preço de saída não está a ser vigiado.`);
  if (L.de) erros.push(`Sem preços deste momento: estes são das ${lisboa(L.de).slice(11, 16)} de ${lisboa(L.de).slice(8, 10)}/${lisboa(L.de).slice(5, 7)}.`);
  const lidas = await env.DB.prepare('select count(*) as n from cripto_licoes where dono=?').bind(dono).first();
  return {
    modo: { id: 'manual' }, modos: MODOS, limites: lim, sugeridos: LIMITES,
    capital: { inicial: lim.capital_inicial, investido: c.investido, disponivel: lim.capital_inicial + c.realizado - c.investido, reserva_minima: lim.capital_inicial - lim.exposicao_max },
    resultados: { realizado: c.realizado, nao_realizado: r2(aberto), perdas_mes: c.perdas_mes }, posicoes, erro_precos: erros.join(' ') || null, sem_preco: sem,
    historico: todas.toReversed().slice(0, 100).map(({ simulacao, dono: _, ...d }) => d), desempenho: desempenho(decs, c.vendas), operacoes_7d: c.operacoes_7d,
    aprendizagem: { total: LICOES.length, concluidas: lidas.n },
  };
}

export function alertas(p, b, n) {
  // Os que têm chave também vão para o telemóvel (ver avisosNovos).
  const out = [], poe = (nivel, texto, chave) => out.push({ nivel, texto, chave }), L = p.limites;
  if (p.erro_precos) poe('alta', p.erro_precos, p.sem_preco.length ? 'semPreco:' + p.sem_preco.join() : undefined);
  if (!b || b.velha) poe('alta', 'A análise do mercado está parada há horas. Não decidas com base nela.', p.posicoes.length ? 'parada' : undefined);
  for (const x of p.posicoes) {
    const m = b?.mercados.find(y => y.par === x.par), a = m?.analise, nome = sigla(x.par);
    if (x.preco_atual && x.stop && x.preco_atual <= x.stop) poe('alta', `${nome}: o preço (${eur(x.preco_atual)}) chegou ao preço a que decidiste sair (${eur(x.stop)}). Revê a posição como planeaste.`, 'saida:' + nome);
    else if (x.preco_atual && x.stop && x.preco_atual <= x.stop * 1.03) poe('media', `${nome}: está a menos de 3 % do preço a que decidiste sair (${eur(x.stop)}).`, 'perto:' + nome);
    // Nas moedas do dinheiro real quem manda sair é a leitura diária (ordensReais); duas regras a dizer coisas diferentes só confundem.
    if (eCripto(x.par) && !REAL.pares.includes(x.par) && a?.media50 && a.fecho < a.media50) poe('media', `${nome}: fechou abaixo do preço médio dos últimos 50 dias. Nas regras da app, isto é sinal de saída.`, 'media50:' + nome);
    if (!eCripto(x.par) && a?.trading?.sair && x.stop) poe('media', `${nome}: fechou abaixo do mínimo dos 10 dias anteriores. Se compraste para trading, é sinal de saída.`, 'minimo10:' + nome);
    if (m?.analise?.guardar && Math.abs(m.var24h) > 0.35) poe('media', `${nome}: o preço mudou muito de um dia para o outro. Pode ser um desdobramento de ações: confirma na corretora.`, 'salto:' + nome);
    if (!x.stop) poe('media', `${nome}: não definiste a que preço sais se correr mal.`);
    if (m?.delisting || eCripto(x.par) && n.itens.some(i => i.tema === 'Delisting na Binance' && i.teus_ativos.includes(nome))) poe('alta', `A Binance anunciou a saída de ${nome}. Revê a posição antes da data indicada.`, 'delisting:' + nome);
  }
  if (n.falhas.some(f => f.startsWith('Binance') || f === 'Notícias')) poe('media', 'Não consegui verificar agora que moedas vão sair da Binance.');
  for (const i of n.itens.filter(i => i.teus_ativos.length && i.grave && i.tema !== 'Delisting na Binance').slice(0, 3)) poe('media', `Notícia sobre ${i.teus_ativos.join(', ')}: ${i.titulo}`, 'noticia:' + i.titulo.slice(0, 80));
  if (p.resultados.perdas_mes >= L.perda_max_mensal) poe('alta', 'Chegaste à perda máxima do mês: pausa nas compras até ao próximo mês.');
  if (p.operacoes_7d >= L.max_operacoes_semana) poe('media', 'Atingiste o número de operações da semana. Esperar também é uma decisão.');
  return out.sort((a, c) => (a.nivel !== 'alta') - (c.nivel !== 'alta'));
}

export async function hoje(env, dono, vivos) {
  const [{ base: b, noticias: n }, e] = await Promise.all([analise(env, 'base', 'noticias'), ler(env, dono)]), { lim, c, decs, agora } = e;
  const L = livros(b, (b?.mercados || []).map(m => m.par), vivos);
  const nov = novidades(n, Object.keys(c.abertas).map(sigla)), p = await estadoPlano(env, dono, b, e, vivos);
  const banca = p.capital.disponivel + soma(p.posicoes.map(x => x.valor_liquido ?? x.custo)), pausa = verificarLimites(lim, c, 0);
  let crit = null;
  if (b && !b.velha) {
    crit = { mercado_a_subir: b.mercado_a_subir, comissao_teste: b.comissao_teste, ativos: b.mercados.map(m => {
      const a = m.analise, preco = L.p[m.par]?.ask || m.preco, r = { par: m.par, base: m.base, classe: m.classe || 'cripto', nome: m.nome, preco, var24h: m.var24h, estado: a.estado, motivos: a.motivos };
      if (m.velho) return { ...r, estado: 'evitar', motivos: ['Sem preços recentes desta bolsa: não decidas com base nele.'] };
      const se = a.queda ? montantePorRisco(lim, c, a.queda, m.par) : 0;
      if (a.guardar) return { ...r, risco: a.risco, guardar: a.guardar, isin: m.isin, dia: m.dia, stop: preco * (1 - a.queda), montante: pausa.length ? 0 : se, comissao: lim.comissao_bolsa_eur };
      if (!a.regras) return r;
      return { ...r, regras: a.regras, passado: a.passado, media50: a.media50, stop: preco * (1 - a.queda), montante: a.estado === 'cumpre' && !pausa.length ? se : 0, montante_se_cumprisse: se,
               intervalo7: { baixo: preco * (1 - a.queda), alto: preco / (1 - a.queda) } };
    }) };
    const ordem = { cumpre: 0, esperar: 1, sem: 2, evitar: 3 }, certas = a => (a.regras || []).filter(r => r.ok).length;
    const testadas = crit.ativos.filter(x => x.passado);
    crit.teste = { ativos: testadas.length, ganham: testadas.filter(x => x.passado.resultado > 0).length };
    crit.ativos.sort((x, y) => ordem[x.estado] - ordem[y.estado] || certas(y) - certas(x));
  }
  const pares = [...new Set(decs.filter(d => d.tipo !== 'nao_operar').map(d => d.par))].slice(-30), f = await analise(env, ...pares.map(x => 'fechos:' + x));
  const series = Object.fromEntries(pares.map(x => [x, Object.fromEntries(f['fechos:' + x] || [])]));
  const serie = evolucao(lim, decs, series, agora.slice(0, 10));
  serie.at(-1).valor = r2(banca);
  const perda = perdaAceite(lim, c), real = ordensReais(b, c, vivos);
  return { banca: { atual: banca, inicial: lim.capital_inicial, investido: c.investido, disponivel: p.capital.disponivel, serie }, limites: lim, perdas_mes: c.perdas_mes,
           operacoes_7d: c.operacoes_7d, criterios: crit, perda_aceite: perda, risco_pct: banca > 0 ? perda / banca : 0, contexto: b?.contexto || {}, atualizado: b?.gerado || null, precos_de: L.de,
           real, alertas: [...alertas(p, b, nov), ...(real?.ordens || []).map(o => ({ chave: `real:${o.acao}:${o.base}:${o.dia}`, nivel: 'media', texto: textoReal(o, real.cambio) }))], noticias: nov.itens.filter(i => i.importancia === 'alta').sort((x, y) => !!y.teus_ativos.length - !!x.teus_ativos.length || (y.data || '').localeCompare(x.data || '')).slice(0, 5),
           sinais: sinaisTrading(b, lim, c).lista.filter(s => s.compensa && s.montante && !pausa.length), bloqueios: pausa, primeira_vez: !e.todas.length };
}

// ---------- trading (curto prazo) e conta de treino ----------

// Sinais de hoje, só nas classes em que a estratégia passou no teste do histórico, refeito em cada análise (bolsa.py).
function sinaisTrading(b, lim, c) {
  const t = b?.trading || {};
  if (!b || b.velha) return { testes: t, lista: [] };
  return { testes: t, lista: b.mercados.filter(m => !m.velho && m.analise.trading?.sinal && t[m.classe]?.aprovada).map(m => {
    const a = m.analise, montante = montantePorRisco(lim, c, a.queda, m.par), valor = montante || lim.max_por_operacao, custo = comissao(lim, m.par, valor);
    return { par: m.par, base: m.base, nome: m.nome, classe: m.classe, isin: m.isin, preco: m.preco, dia: a.trading.dia, maximo20: a.trading.maximo20, minimo10: a.trading.minimo10, stop: m.preco * (1 - a.queda),
             montante, compensa: custo / valor <= CUSTO_TRADING, custo_ida_volta: r2(2 * custo), media_eur: r2(valor * t[m.classe].media), valor };
  }) };
}
// Motivo para sair de uma posição de trading. Só contam dias fechados depois da compra.
function motivoSaida(x, preco, t) {
  if (x.stop && preco > 0 && preco <= x.stop) return 'Chegou ao preço de saída.';
  return t?.sair && t.dia >= x.desde.slice(0, 10) ? 'Fechou abaixo do mínimo de 10 dias: sinal de saída.' : null;
}
async function contaFingida(env, dono, b, vivos) {
  const e = await ler(env, dono), p = await estadoPlano(env, dono, b, e, vivos), f = Object.fromEntries((b?.mercados || []).map(m => [m.par, m]));
  return { banca: r2(p.capital.disponivel + soma(p.posicoes.map(x => x.valor_liquido ?? x.custo))), inicial: p.capital.inicial, disponivel: p.capital.disponivel, desempenho: p.desempenho, erro_precos: p.erro_precos,
    posicoes: p.posicoes.map(x => ({ ...x, base: sigla(x.par), sair: /^#robo (nasdaq|tendencia)$/.test(dono) ? null : motivoSaida(x, x.preco_atual, f[x.par]?.analise.trading) })),
    fechadas: e.c.vendas.slice(-10).toReversed().map(v => ({ data: v.data, base: sigla(v.par), nome: f[v.par]?.nome, resultado: r2(v.resultado) })) };
}
// O robô TCT (tct.py) corre na análise, vela a vela. Aqui só se mostra o que ele registou.
const contaTct = t => ({ nome: 'Nasdaq TCT', tct: true, banca: r2(t.banca), inicial: t.inicial, desempenho: { vendas: t.vendas, ganhas: t.ganhas }, posicoes: [], desde: t.desde, visto: t.visto,
  aberta: t.aberta && { ...t.aberta, preco: t.preco }, fechadas: t.ops.slice(-10).toReversed().map(o => ({ data: lisboa(o.fechou), base: 'Nasdaq', nome: o.lado > 0 ? 'Subida' : 'Descida', resultado: r2(o.resultado) })) });
const contaMinutos = t => ({ nome: 'Leitura em 15 minutos', minutos: true, banca: r2(t.banca), inicial: t.inicial, desempenho: { vendas: t.vendas, ganhas: t.ganhas }, posicoes: [], desde: t.desde, visto: t.visto, ordens: t.ordens, custos: r2(t.custos),
  dentro: Object.entries(t.contas).filter(([, c]) => c.parte > 0).map(([par, c]) => ({ par, base: sigla(par), valor: r2(c.parte * c.valor) })),
  fechadas: t.ops.slice(-10).toReversed().map(o => ({ data: lisboa(o.fechou), base: sigla(o.par), resultado: r2(o.resultado) })) });
// Leitura do gráfico de um ativo, com as últimas 180 velas: por dia (tendencia.py) ou em minutos (minutos.py).
async function leitura(env, par, escala = '1d', dono, vivos) {
  validarPar(par);
  if (!['1d', '1h', '15m', '5m'].includes(escala)) mau('Não conheço essa escala.');
  const { base: b, ...f } = await analise(env, 'base', (escala === '1d' ? 'fechos:' : 'min:') + par), m = b?.mercados.find(x => x.par === par && x.analise.tendencia && !x.velho);
  if (!m || b.velha) mau('Sem leitura para este ativo agora.', 503);
  const quem = { par, escala, base: m.base, nome: m.nome, classe: m.classe || 'cripto', mexc: m.mexc };
  if (escala !== '1d') return { ...quem, ...(f['min:' + par]?.[escala] || mau('Ainda sem velas de minutos para este gráfico. Tenta daqui a 10 minutos.', 503)), dia_forca: m.analise.tendencia.forca };
  return { ...quem, ...m.analise.tendencia, ...(REAL.pares.includes(par) ? { real: (r => r && { maximo: r.maximo, ...r.lista.find(o => o.par === par) })(ordensReais(b, (await ler(env, dono)).c, vivos)) } : {}), serie: (f['fechos:' + par] || []).filter(x => x[0] <= m.analise.tendencia.dia).slice(-180) };
}
async function trading(env, dono, vivos) {
  const { base: b, robo: ronda, tct, robo_min } = await analise(env, 'base', 'robo', 'tct', 'robo_min'), e = await ler(env, dono);
  return { ...sinaisTrading(b, e.lim, e.c), limites: e.lim, atualizado: b?.gerado || null, limites_robo: LIM_ROBO, leituras: b && !b.velha ? b.mercados.filter(m => m.analise.tendencia && !m.velho).map(m => ({ par: m.par, base: m.base, nome: m.nome, forca: m.analise.tendencia.forca })) : [],
    dia: Object.fromEntries(['cripto', 'etf'].filter(k => b?.trading?.['dia_' + k] && !b.velha).map(k => [k, { ...b.trading['dia_' + k], lista: b.trading['dia_' + k].lista.map(x => {
      const m = b.mercados.find(m => m.par === x.par), risco = e.lim.capital_inicial * RISCO_DIA;
      return { ...x, base: sigla(x.par), nome: m?.nome, classe: m?.classe || 'cripto', mexc: m?.mexc, risco, montante: Math.min(risco / (x.movimento + x.custo), e.lim.max_por_operacao) };
    }) }])), nasdaq: (m => m && !m.velho ? { par: m.par, nome: m.nome, isin: m.isin, preco: m.preco, dia_preco: m.dia, ...m.analise.mensal } : null)(b?.mercados.find(m => m.analise.mensal)), treino: await contaFingida(env, dono + TREINO, b, vivos),
    robos: ronda ? await Promise.all(ROBOS.map(async r => ({ nome: r.nome, experiencia: r.so_aprovadas === false, ...await contaFingida(env, r.dono, b, vivos) }))).then(rs => [...rs, ...(robo_min ? [contaMinutos(robo_min)] : []), ...(tct ? [contaTct(tct)] : [])]) : [], ronda,
    ativos: (b?.mercados || []).filter(m => !m.velho && !m.delisting && m.analise.queda).map(m => ({ par: m.par, base: m.base, nome: m.nome, classe: m.classe || 'cripto' })) };
}
// Compra ou vende a fingir ao preço do momento. Passa pelas mesmas validações do plano real, noutra conta.
async function treinar(env, conta, d, vivos, porque = 'Treino') {
  const par = String(d.par ?? '').toUpperCase();
  if (d.acao === 'recomecar') { await env.DB.prepare('delete from cripto_decisoes where dono=?').bind(conta).run(); return { ok: true }; }
  if (!['comprar', 'vender'].includes(d.acao)) mau('Diz se queres comprar ou vender.');
  validarPar(par);
  const { base: b } = await analise(env, 'base'), { lim, c } = await ler(env, conta), m = b?.mercados.find(x => x.par === par), l = livros(b, [par], vivos).p[par];
  if (!m || !l || b.velha) mau('Sem preço atual para este ativo. Tenta daqui a pouco.');
  if (d.acao === 'vender') {
    const p = c.abertas[par] || mau('Não tens este ativo no treino.'), qtd = Math.min(p.quantidade, d.quantidade ?? Infinity);  // sem quantidade vende tudo
    return registar(env, conta, { tipo: 'venda', par, quantidade: qtd, preco: l.bid, comissao_eur: comissao(lim, par, qtd * l.bid), justificacao: porque });
  }
  const montante = numero(d.montante, 'o montante'), taxa = comissao(lim, par, montante), livre = lim.capital_inicial + c.realizado - c.investido;
  if (!(montante >= 1)) mau('O mínimo é 1 €.');
  if (montante > livre + 1e-9) mau(`No treino só tens ${eur(livre)} por investir.`);
  if (taxa >= montante) mau('A comissão levava o dinheiro todo. Muda-a em Plano, se a tua corretora cobrar menos.');
  return registar(env, conta, { tipo: 'compra', par, quantidade: (montante - taxa) / l.ask, preco: l.ask, comissao_eur: taxa, stop: m.analise.queda && d.stop !== false ? l.ask * (1 - m.analise.queda) : null, justificacao: porque });
}

// Uma ronda dos robôs, chamada pelo GitHub (avisar.mjs). Só negoceia com preços frescos: cripto com o preço do momento, bolsa durante a sessão.
export async function robo(env, vivos, agora = Date.now()) {
  const { base: b, robo: antes } = await analise(env, 'base', 'robo'), feitas = [], hora = lisboa(agora), t = b?.trading || {};
  if (!b || b.velha) return feitas;
  const fresco = m => eCripto(m.par) ? naMexc(m, vivos)?.bid > 0 && naMexc(m, vivos).ask > 0 : m.dia === hora.slice(0, 10) && hora.slice(11, 16) >= '08:15' && hora.slice(11, 16) < '16:30' && agora - Date.parse(m.visto_em) < 36e5;
  for (const r of ROBOS) {
    const ms = b.mercados.filter(m => (r.mensal ? m.analise.mensal : r.leitura ? m.analise.tendencia && r.leitura.includes(m.par) : r.classes.includes(m.classe || 'cripto')) && fresco(m));
    const negociar = async (m, d, porque) => { await treinar(env, r.dono, { ...d, par: m.par }, vivos, porque); feitas.push(d.acao + ' ' + m.par); };
    let e = await ler(env, r.dono);
    if (r.leitura) {  // a banca divide-se em partes iguais; põe a parte que a leitura pede, uma vez por dia, e só se a diferença passar de 10 %
      const valor = par => (e.c.abertas[par]?.quantidade || 0) * (livros(b, [par], vivos).p[par]?.bid || 0);
      for (const m of ms) {
        e = await ler(env, r.dono);
        const { peso, dia, forca, prazos } = m.analise.tendencia, quota = (e.lim.capital_inicial + e.c.realizado - e.c.investido + soma(Object.keys(e.c.abertas).map(valor))) / r.leitura.length;
        const tem = valor(m.par), livre = e.lim.capital_inicial + e.c.realizado - e.c.investido;
        const o = !e.decs.some(d => d.par === m.par && d.data.slice(0, 10) > dia) && ajuste(peso * quota, tem, 0.1 * quota, e.lim.minimo_ordem);
        if (!o) continue;
        const porque = `${forca} de ${prazos} prazos em subida.`;
        if (o.acao === 'comprar') { const montante = Math.floor(Math.min(o.montante, livre) * 100) / 100; if (montante >= e.lim.minimo_ordem) await negociar(m, { acao: 'comprar', montante, stop: false }, porque); }
        else await negociar(m, o.tudo ? { acao: 'vender' } : { acao: 'vender', quantidade: e.c.abertas[m.par].quantidade * o.montante / tem }, porque);
      }
      continue;
    }
    if (r.mensal) {
      for (const m of ms) {
        const { dentro, dia } = m.analise.mensal, tem = !!e.c.abertas[m.par], livre = e.lim.capital_inicial + e.c.realizado - e.c.investido;
        if (dentro === tem || e.decs.some(d => d.data.slice(0, 10) > dia)) continue;  // uma decisão por cada fecho de mês
        if (tem) await negociar(m, { acao: 'vender' }, 'O mês fechou abaixo da média de 200 dias.');
        else if (livre >= MINIMO_ORDEM) await negociar(m, { acao: 'comprar', montante: Math.floor(livre * 100) / 100, stop: false }, 'O mês fechou acima da média de 200 dias.');
      }
      continue;
    }
    for (const m of ms) {
      const x = e.c.abertas[m.par], porque = x && motivoSaida(x, eCripto(m.par) ? naMexc(m, vivos).bid : m.preco, m.analise.trading);
      if (porque) await negociar(m, { acao: 'vender' }, porque);
    }
    for (const m of ms) {
      const s = m.analise.trading;
      if (!s?.sinal || m.delisting || (r.so_aprovadas && !t[m.classe]?.aprovada)) continue;
      e = await ler(env, r.dono);
      if (e.c.abertas[m.par] || e.decs.some(d => d.par === m.par && d.data.slice(0, 10) > s.dia)) continue;  // cada sinal só serve uma vez
      const montante = verificarLimites(e.lim, e.c, 0).length ? 0 : montantePorRisco(e.lim, e.c, m.analise.queda, m.par);
      if (montante) await negociar(m, { acao: 'comprar', montante }, 'Fechou acima do máximo de 20 dias.');
    }
  }
  await env.DB.prepare('insert or replace into cripto_analise(chave, valor) values(?,?)').bind('robo', JSON.stringify({ desde: antes?.desde || hora.slice(0, 10), visto: new Date(agora).toISOString() })).run();
  return feitas;
}
// O que os robôs fizeram nos últimos 2 dias, para os avisos.
export async function feitosRobo(env, agora = Date.now()) {
  const desde = lisboa(agora - 2 * DIAS), out = [], { tct } = await analise(env, 'tct');
  for (const o of tct?.ops || []) if (o.fechou >= agora - 2 * DIAS) out.push({ chave: 'tct:' + o.fechou, titulo: 'Crypto Mentor: robô TCT',
    texto: `A fingir, no Nasdaq: fechou uma aposta na ${o.lado > 0 ? 'subida' : 'descida'} com ${o.resultado < 0 ? 'perda' : 'ganho'} de ${eur(Math.abs(r2(o.resultado)), 2)}. Não é um conselho para fazeres igual.` });
  for (const r of ROBOS) {
    const { decs, c } = await ler(env, r.dono);
    for (const d of decs.filter(x => x.data >= desde)) {
      const v = d.tipo === 'venda' && c.vendas.find(x => x.par === d.par && x.data === d.data);
      out.push({ chave: 'robo:' + d.id, titulo: 'Crypto Mentor: robô', texto: `A fingir, o robô ${v ? `vendeu ${sigla(d.par)}: ${v.resultado < 0 ? 'perda' : 'ganho'} de ${eur(Math.abs(r2(v.resultado)), 2)}.` : `comprou ${eur(r2(d.quantidade * d.preco), 2)} de ${sigla(d.par)}.`} ${d.justificacao} Não é um conselho para fazeres igual.` });
    }
  }
  return out;
}

// ---------- avisos no telemóvel (ntfy.sh, como no Bigodds) ----------

// O que enviar agora. Cada aviso vai uma vez; só o preço de saída se repete, de 24 em 24 h, enquanto durar.
// De noite (22h-8h) só segue o que é urgente; o resto espera pela manhã. h: resposta de hoje(); vistos: {chave: {enviado, ultimo}}.
export function avisosNovos(h, vistos, agora, hora) {
  const urgente = a => /^(saida|delisting):/.test(a.chave);
  const lista = h.alertas.filter(a => a.chave).map(a => ({ ...a, urgente: urgente(a), titulo: urgente(a) ? 'Crypto Mentor: urgente' : 'Crypto Mentor' }));
  if (h.criterios && !h.bloqueios.length) for (const a of h.criterios.ativos.filter(a => a.estado === 'cumpre' && a.montante))
    lista.push({ chave: 'regras:' + a.base, titulo: 'Crypto Mentor', texto: `${a.base} passou a cumprir as regras. Não garante ganho: vê na app o risco e quanto pôr, no máximo, antes de decidir.` });
  for (const s of h.sinais || []) lista.push({ chave: 'trading:' + s.base, titulo: 'Crypto Mentor: trading', texto: `${s.nome || s.base}: sinal de compra de curto prazo. Sai se descer até ${eur(s.stop)}. Na maioria das vezes estes sinais perdem um pouco: vê na app antes de decidir.` });
  lista.push(...(h.robo || []));
  const novos = [], depois = Object.fromEntries(Object.entries(vistos).filter(([, v]) => agora - v.ultimo < 3 * DIAS));  // volta a avisar se a situação desaparecer 3 dias
  for (const a of lista) {
    const v = depois[a.chave];
    if (v) v.ultimo = agora;
    if (v && !(a.chave.startsWith('saida:') && agora - v.enviado >= DIAS)) continue;
    if (!a.urgente && (hora < 8 || hora >= 22)) continue;
    novos.push(a);
  }
  return { novos, depois };
}
async function avisos(env, dono, d) {
  const antes = await env.DB.prepare('select ativo, canal, vistos from cripto_avisos where dono=?').bind(dono).first();
  if (!d) return { ativo: !!antes?.ativo, canal: antes?.canal || null, do_bigodds: !!antes?.canal?.startsWith('bigodds-'), por_confirmar: !!antes?.ativo && antes.vistos == null };
  let canal = antes?.canal;
  if (d.ativo === true && !canal) {
    const b = await env.KV.get('ntfy:' + dono, 'json');  // quem já recebe os do Bigodds não precisa de configurar nada
    canal = b?.ativo && b.topic ? b.topic : 'crypto-mentor-' + [...crypto.getRandomValues(new Uint8Array(16))].map(x => 'abcdefghijklmnopqrstuvwxyz234567'[x % 32]).join('');
  }
  await env.DB.prepare('insert into cripto_avisos(dono, ativo, canal) values(?,?,?) on conflict(dono) do update set vistos=case when cripto_avisos.ativo=1 then vistos end, ativo=excluded.ativo, canal=excluded.canal').bind(dono, d.ativo === true ? 1 : 0, canal ?? null).run();
  return avisos(env, dono);
}

async function simular(env, dono, q, vivos) {
  const montante = Number(q.get('montante')), limite = q.get('preco') ? Number(q.get('preco')) : null, par = (q.get('par') || '').toUpperCase();
  if (!(montante > 0 && montante < 1e6) || (limite !== null && !(limite > 0 && limite < 1e9))) mau('Montante e preço têm de ser números positivos.');
  validarPar(par);
  const [{ base: b }, { lim, c }] = await Promise.all([analise(env, 'base'), ler(env, dono)]), m = b?.mercados.find(x => x.par === par), a = m?.analise;
  if (!m || !a.queda || m.velho) mau('Não há dados suficientes para simular este ativo.');
  if (m.delisting) mau(`A Binance anunciou a saída de ${m.base}: a simulação de compra está bloqueada.`);
  const L = livros(b, [par], vivos), { bid, ask } = L.p[par], cripto = eCripto(par), usdt = cripto && m.mexc?.endsWith('USDT'), custo = v => comissao(lim, par, v);
  const preco = limite ? arredondarAbaixo(limite, m.filtros.tick) : ask;
  if (!(preco > 0 && bid > 0 && ask >= bid)) mau('Sem preço válido para este ativo. Confirma o preço limite.');
  const qtd = arredondarAbaixo((cripto ? montante : montante - custo(montante)) / preco, m.filtros.step), ordem = qtd * preco;
  const gasto = cripto ? ordem : ordem + custo(montante), liq = cripto ? qtd * (1 - lim.comissao_pct / 100) : qtd;  // na cripto a comissão sai da quantidade recebida; na bolsa paga-se à parte
  if (!(qtd > 0) || qtd < Number(m.filtros.min_qtd) || ordem < Number(m.filtros.min_total)) mau(`Montante abaixo do mínimo para ${m.base} (${eur(Number(m.filtros.min_total))}).`);
  const saida = (descricao, p) => { const v = liq * p - custo(liq * p); return { descricao, preco: p, valor_liquido: r2(v), resultado_eur: r2(v - gasto), resultado_pct: v / gasto - 1 }; };
  const ref = bid * preco / ask, stop = preco * (1 - a.queda), perda = gasto - (liq * stop - custo(liq * stop)), aceite = perdaAceite(lim, c), avisos = [...m.avisos];
  if (L.de) avisos.push('Sem o preço deste momento: usei o da última análise.');
  if (perda > aceite * 1.02) {
    const max = montantePorRisco(lim, c, a.queda, par, montante);
    avisos.push(`Se correr mal e saíres ao preço definido, perdes cerca de ${eur(perda, 2)}: mais do que os ${eur(aceite, 2)} que aceitas perder. ${max ? `Para respeitar isso, põe no máximo ${eur(max)}.` : 'Nem a compra mínima respeita esse limite.'}`);
  }
  const ida = custo(gasto), volta = custo(liq * ref);
  if (!cripto && (ida + volta) / gasto > 0.01) avisos.unshift(`Só em comissões perdes ${eur(ida + volta, 2)}, ${(100 * (ida + volta) / gasto).toFixed(1).replace('.', ',')} % do que investes. Se a tua corretora cobrar menos do que ${eur(lim.comissao_bolsa_eur)} por ordem, muda isso em Plano.`);
  const falhas = verificarLimites(lim, c, gasto);
  return {
    par, cripto: m.base, nome: m.nome, bolsa: !cripto, tipo: `compra (${limite ? 'limite' : 'mercado'})`, quantidade: qtd, quantidade_recebida: Number(liq.toFixed(10)), preco_estimado: preco, exposicao_total_eur: r2(gasto),
    estado: b.velha ? 'esperar' : a.estado, regras_falhadas: (a.regras || []).filter(r => !r.ok).map(r => r.texto),
    custos: { comissao_compra_eur: Number(ida.toFixed(4)), comissao_venda_estimada_eur: Number(volta.toFixed(4)), spread_pct: cripto ? (ask - bid) / ((ask + bid) / 2) : null, comissao_pct: lim.comissao_pct },
    risco: { preco_stop: stop, perda_no_stop_eur: r2(perda), preco_equilibrio: cripto ? gasto / (liq * (1 - lim.comissao_pct / 100)) : (gasto + lim.comissao_bolsa_eur) / liq, alertas: avisos, cenarios: [
      saida('Subida típica em 7 dias', ref / Math.sqrt(1 - a.queda)), saida('Preço igual: só pagas custos', ref), saida('Descida típica em 7 dias', ref * Math.sqrt(1 - a.queda)),
      saida('Descida forte em 7 dias', ref * (1 - a.queda)), saida('Pior queda em 7 dias dos últimos 90 dias', ref * (1 + a.pior7))] },
    invalidacao: [`O preço desce até ${eur(stop)} (perdes cerca de ${eur(perda, 2)}).`, cripto ? `O dia fecha abaixo do preço médio dos últimos 50 dias (${eur(a.media50)}), se estava acima quando compraste.` : `Em trading: o dia fecha abaixo do mínimo de 10 dias (${eur(a.trading.minimo10)}).`],
    limites: { dentro: !falhas.length, falhas },
    guia: !cripto ? ['Usa uma corretora autorizada: confirma-a no registo da CMVM.', `Procura pelo código ISIN ${m.isin} e confirma que o nome é ${m.nome}.`,
      'Compra a ação ou o fundo a sério. Não uses CFD, margem, alavancagem nem derivados: a corretora pode mostrá-los ao lado.',
      `Escolhe Comprar, ordem limite, preço ${eur(preco)}, com a bolsa aberta. Esta quantidade é uma fração (${String(qtd).replace('.', ',')}): nem todas as corretoras as vendem.`,
      'Antes de confirmar, vê a comissão e, se a cotação for em dólares, o custo do câmbio.', `Cria uma ordem de venda (stop) em ${eur(stop)}, ou pelo menos um alerta de preço. Se a bolsa abrir em queda, podes vender abaixo disso.`,
      'Regista aqui a operação com o preço e a comissão que pagaste.'] : ['A MEXC não tem licença europeia: não deixes lá mais do que aceitas perder.',
      ...(usdt ? ['Primeiro troca os euros por USDT, no par EUR/USDT.'] : []),
      `Na MEXC, na negociação à vista (Spot), procura ${m.base}/${usdt ? 'USDT' : 'EUR'}. Não uses futuros, margem nem alavancagem.`,
      usdt ? 'Escolhe Comprar, ordem «Limite», ao preço que aparecer lá em USDT. O daqui está em euros e já inclui a troca.' : `Escolhe Comprar, ordem «Limite», preço ${eur(preco)}. A ordem «Mercado» pode sair mais cara.`,
      `Montante: ${eur(gasto)} (cerca de ${String(qtd).replace('.', ',')} ${m.base}).`, 'Antes de confirmar, vê a comissão. Se for maior do que a desta simulação, o resultado piora.',
      `Na mesma ordem, liga a opção TP/SL e põe a perda (SL) ${usdt ? `${(100 * (1 - stop / preco)).toFixed(1).replace('.', ',')} % abaixo do preço de compra` : `em ${eur(stop)}`}. A MEXC vende sozinha se lá chegar, mesmo contigo longe. Só fica ativa depois de a compra estar completa, e numa queda muito rápida pode não vender a esse preço.`, 'Regista aqui a operação com o preço e a comissão que pagaste.'],
    fontes: [cripto ? { fonte: 'MEXC, preços públicos', obtido_em: L.de || new Date().toISOString() } : { fonte: 'Yahoo Finance, com atraso', obtido_em: m.visto_em }, { fonte: 'Análise da Crypto Mentor', obtido_em: b.gerado }],
  };
}

// ---------- escrita ----------

// Dois pedidos ao mesmo tempo não passam ambos: só grava se nada mudou desde que as regras foram verificadas.
const VERSAO = '(select count(*) + coalesce(sum(anulada), 0) from cripto_decisoes where dono=?) = ?';
const gravado = r => { if (!(r.meta?.changes ?? r.changes)) mau('Houve outro registo ao mesmo tempo: atualiza e confirma antes de repetir.', 409); };

export async function registar(env, dono, d) {
  const { tipo } = d, par = String(d.par ?? '').trim().toUpperCase().replace('/', ''), porque = String(d.justificacao ?? '').trim().slice(0, 2000);
  if (!['compra', 'venda', 'nao_operar'].includes(tipo)) mau('Diz se compraste, vendeste ou decidiste não operar.');
  validarPar(par);
  if (!porque) mau('Escreve o porquê: é o que te permite aprender com a decisão.');
  const { lim, c, decs, agora, versao } = await ler(env, dono);
  let data = agora;
  if (d.data) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?$/.exec(String(d.data));
    const t = m && Date.parse(`${m[1]}T${m[2]}Z`);
    if (!m || Number.isNaN(t) || !new Date(t).toISOString().startsWith(m[1])) mau('Data inválida.');
    data = m[1] + 'T' + m[2] + (m[3] || ':00');
    if (t > Date.parse(agora + 'Z') + 3e5 || data < '2017') mau('A data da operação não pode ser no futuro.');
  }
  let quantidade = 0, preco = 0, taxa = 0, stop = null, avisos = [];
  if (tipo !== 'nao_operar') {
    quantidade = numero(d.quantidade, 'a quantidade'); preco = numero(d.preco, 'o preço'); taxa = numero(d.comissao_eur, 'a comissão', false) || 0;
    if (!(quantidade > 0 && preco > 0 && taxa >= 0)) mau('A quantidade e o preço têm de ser positivos.');
    if (taxa > quantidade * preco * 0.05 && (eCripto(par) || taxa > 20)) mau('Comissão acima de 5 % do valor: confirma se a escreveste em euros.');  // na bolsa, 1 € numa compra pequena é normal
    if (tipo === 'compra') {
      stop = numero(d.stop, 'o preço de saída', false);
      if (stop !== null && !(stop > 0 && stop < preco)) mau('O preço de saída tem de ser abaixo do preço de compra.');
      avisos = verificarLimites(lim, c, quantidade * preco + taxa);  // regista na mesma (a compra já aconteceu), mas assinala
      if (stop === null) avisos.push('Não definiste a que preço sais se correr mal: decide-o já.');
    }
    const nova = { data, tipo, par, quantidade, preco, comissao_eur: taxa, stop };
    fifo([...decs, nova].sort((x, y) => x.data < y.data ? -1 : x.data > y.data ? 1 : 0));  // recusa vender o que não havia nessa data
  }
  const ha2min = lisboa(Date.now() - 12e4);
  if (decs.some(x => x.data === data && x.tipo === tipo && x.par === par && x.quantidade === quantidade && x.preco === preco && x.registado_em >= ha2min))
    mau('Este registo acabou de ser guardado: não o gravei duas vezes.');
  const sim = d.simulacao && typeof d.simulacao === 'object' ? JSON.stringify(d.simulacao).slice(0, 8000) : null;
  gravado(await env.DB.prepare(`insert into cripto_decisoes(dono, data, tipo, par, quantidade, preco, comissao_eur, justificacao, simulacao, alertas, stop, registado_em)
    select ?,?,?,?,?,?,?,?,?,?,?,? where ${VERSAO}`).bind(dono, data, tipo, par, quantidade, preco, taxa, porque, sim, JSON.stringify(avisos), stop, agora, dono, versao).run());
  return { ok: true, alertas: avisos };
}

async function anular(env, dono, d) {
  const motivo = String(d.motivo ?? '').trim().slice(0, 500), { decs, versao } = await ler(env, dono);
  if (!motivo) mau('Indica o motivo da anulação.');
  if (!decs.some(x => x.id === d.id)) mau('Registo inexistente ou já anulado.');
  try { fifo(decs.filter(x => x.id !== d.id)); } catch { mau('Há vendas que dependem desta compra: anula primeiro essas vendas.'); }
  gravado(await env.DB.prepare(`update cripto_decisoes set anulada=1, motivo_anulacao=? where id=? and dono=? and anulada=0 and ${VERSAO}`).bind(motivo, d.id, dono, dono, versao).run());
  return { ok: true };
}

async function guardarLimites(env, dono, d) {
  const { lim } = await ler(env, dono);
  for (const k in LIMITES) if (d[k] !== undefined) lim[k] = d[k];
  for (const k in LIMITES) if (typeof lim[k] !== 'number' || !Number.isFinite(lim[k]) || lim[k] < 0 || (!lim[k] && !k.startsWith('comissao'))) mau(`${NOMES_LIMITES[k]} tem de ser um número positivo.`);
  if (lim.capital_inicial > TETO_CAPITAL) mau(`O capital inicial não pode passar de ${TETO_CAPITAL} €.`);
  if (!(lim.max_por_operacao <= lim.exposicao_max && lim.exposicao_max <= lim.capital_inicial)) mau('O máximo por compra não pode passar o máximo investido, e este não pode passar o capital inicial.');
  if (lim.perda_max_por_operacao > lim.max_por_operacao) mau('A perda máxima por compra não pode ser maior do que a própria compra.');
  if (lim.comissao_pct >= 5) mau('Comissão irrealista: indica a percentagem (ex.: 0,4).');
  if (lim.comissao_bolsa_eur > 50) mau('Comissão da bolsa irrealista: indica quantos euros pagas por ordem (ex.: 1).');
  await env.DB.batch(Object.keys(LIMITES).map(k => env.DB.prepare('insert or replace into cripto_config(dono, chave, valor) values(?,?,?)').bind(dono, k, lim[k])));
  return { ok: true };
}

// ---------- exportações (Excel PT: ponto e vírgula, vírgula decimal, acentos com BOM) ----------

const n = (x, casas = 2) => x.toFixed(casas).replace('.', ',');
const celula = v => { const s = String(v ?? ''), t = /^[=+\-@\t\r]/.test(s) && !/^-?[\d,]+$/.test(s) ? "'" + s : s; return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };  // o Excel não executa texto como fórmula
const csv = ls => '﻿' + ls.map(l => l.map(celula).join(';')).join('\r\n') + '\r\n';
const maisAnos = (dia, n) => `${Number(dia.slice(0, 4)) + n}${dia.slice(4, 10)}`;
// Cripto: excluída com 365 dias. Valores mobiliários: parte excluída conforme os anos (CIRS, art. 43.º, n.º 5, consultado a 17/12/2026).
function regraIrs(par, p, venda) {
  if (eCripto(par)) return p.dias >= 365 ? 'Excluído de tributação (detido 365 dias ou mais)' : 'Tributável (28 % ou englobamento)';
  const c = p.data_compra, v = venda.slice(0, 10), fora = v >= maisAnos(c, 8) ? 30 : v >= maisAnos(c, 5) ? 20 : v > maisAnos(c, 2) ? 10 : 0;
  return `Tributável (28 % ou englobamento)${fora ? `, com ${fora} % do resultado excluído` : ''}`;
}
export function csvIrs(decs) {
  const ls = [['Data de venda', 'Ativo', 'Par', 'Quantidade', 'Data de aquisição', 'Valor de aquisição (€, c/ comissão)', 'Valor de realização (€, líquido de comissão)', 'Resultado (€)', 'Dias detido', 'Regra geral']];
  for (const v of fifo(decs).vendas) for (const p of v.partes)
    ls.push([v.data.slice(0, 10), sigla(v.par), v.par, n(p.quantidade, 8), p.data_compra.slice(0, 10), n(p.custo), n(p.receita), n(p.receita - p.custo), p.dias, regraIrs(v.par, p, v.data)]);
  return csv([...ls, [], ['Nota: cálculo informativo pelo método FIFO, assumindo uma só plataforma (a lei aplica o FIFO por plataforma). Confirma com um contabilista antes de entregar a declaração.']]);
}
const csvDiario = todas => csv([['Data', 'Decisão', 'Par', 'Quantidade', 'Preço (€)', 'Comissão (€)', 'Preço de saída (€)', 'Porquê', 'Anulada', 'Motivo'],
  ...todas.map(d => [d.data, d.tipo, d.par, n(d.quantidade, 8), n(d.preco, 8), n(d.comissao_eur, 4), d.stop ? n(d.stop, 8) : '', d.justificacao, d.anulada ? 'sim' : '', d.motivo_anulacao])]);

// ---------- entrada ----------

function igual(a, b) {  // compara sem dar pistas pelo tempo de resposta
  let d = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) d |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return d === 0;
}
const CAB = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (status, o) => new Response(JSON.stringify(o), { status, headers: { ...CAB, 'Content-Type': 'application/json; charset=utf-8' } });
const ficheiro = (nome, t) => new Response(t, { headers: { ...CAB, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${nome}"` } });

export async function handle(request, env) {
  const url = new URL(request.url), rota = url.pathname.replace(/^\/api\//, ''), chave = decodificar(request.headers.get('x-chave'));
  if (rota === 'saude') {  // pública e sem dados de ninguém: faz as contas do Hoje para uma conta que não existe
    try {
      const h = await hoje(env, '', {}), f = await analise(env, 'fechos:BTCEUR'), ok = !!h.criterios && f['fechos:BTCEUR']?.length > 700;
      return json(ok ? 200 : 503, { ok, analise: h.atualizado });
    } catch (e) { console.error('saude', e.message); return json(503, { ok: false }); }
  }
  let dono = null;
  for (const a of accounts(env)) if (igual(chave, a.chave)) dono = a.nome;  // as mesmas contas do Bigodds
  if (!dono) {
    if (chave) await new Promise(r => setTimeout(r, 800));  // adivinhar palavras-passe fica impraticável
    return json(401, { erro: chave ? 'Palavra-passe errada. É a mesma do Bigodds.' : 'Entra com a tua palavra-passe.' });
  }
  const vivos = /^(hoje|plano|simular|trading|treino|leitura)$/.test(rota) ? await precosMexc().catch(() => ({})) : {};  // sem eles a app usa os da última análise e avisa
  try {
    if (request.method === 'GET') switch (rota) {
      case 'leitura': return json(200, await leitura(env, String(url.searchParams.get('par') || ''), url.searchParams.get('escala') || undefined, dono, vivos));
      case 'trading': return json(200, await trading(env, dono, vivos));
      case 'hoje': return json(200, await hoje(env, dono, vivos));
      case 'plano': return json(200, await estadoPlano(env, dono, (await analise(env, 'base')).base, await ler(env, dono), vivos));
      case 'mercado': { const { base: b, noticias: nt } = await analise(env, 'base', 'noticias');
        if (!b) mau('Ainda sem análise: a primeira corre dentro de 30 minutos.', 503);
        return json(200, { atualizado: b.gerado, contexto: b.contexto, mercados: b.mercados.map(({ analise, filtros, ...m }) => ({ ...m, classe: m.classe || 'cripto', risco: analise.risco, guardar: analise.guardar, simulavel: !!analise.queda && !m.delisting && !m.velho })), listagens: (nt?.itens || []).filter(i => i.tema === 'Nova listagem na Binance').slice(0, 8) }); }
      case 'noticias': { const [a, e] = await Promise.all([analise(env, 'noticias'), ler(env, dono)]); return json(200, novidades(a.noticias, Object.keys(e.c.abertas).map(sigla))); }
      case 'oportunidades': return json(200, (await analise(env, 'oportunidades')).oportunidades || mau('Ainda sem análise: a primeira corre dentro de 30 minutos.', 503));
      case 'avisos': return json(200, await avisos(env, dono));
      case 'simular': return json(200, await simular(env, dono, url.searchParams, vivos));
      case 'periodico': {
        const par = url.searchParams.get('par') || '', m = Number(url.searchParams.get('montante')), s = Number(url.searchParams.get('semanas'));
        validarPar(par);
        if (!(m >= 1 && m <= 1000 && Number.isInteger(s) && s >= 4 && s <= 104)) mau('Montante entre 1 € e 1000 € por semana; período entre 4 e 104 semanas.');
        const passo = eCripto(par) ? 7 : 5, f = ((await analise(env, 'fechos:' + par))['fechos:' + par] || []).slice(-(s * passo + 1)).map(v => v[1]);
        if (f.length < s * passo + 1) mau('Este ativo não tem histórico suficiente para esse período.');
        const { lim } = await ler(env, dono);
        return json(200, periodico(f, m, s, x => comissao(lim, par, x), passo)); }
      case 'licoes': return json(200, { licoes: LICOES, concluidas: Object.fromEntries((await env.DB.prepare('select id, concluida_em from cripto_licoes where dono=?').bind(dono).all()).results.map(r => [r.id, r.concluida_em])) });
      case 'exportar/irs.csv': return ficheiro('crypto-mentor-irs.csv', csvIrs((await ler(env, dono)).decs));
      case 'exportar/diario.csv': return ficheiro('crypto-mentor-diario.csv', csvDiario((await ler(env, dono)).todas));
      default: return json(404, { erro: 'Não encontrado.' });
    }
    if (request.method !== 'POST') return json(405, { erro: 'Método não suportado.' });
    if (!(request.headers.get('content-type') || '').startsWith('application/json')) mau('O pedido tem de ser JSON.');
    const texto = await request.text();
    if (texto.length > 30000) mau('Pedido demasiado grande.', 413);
    const d = JSON.parse(texto);
    if (!d || typeof d !== 'object' || Array.isArray(d)) mau('Pedido inválido.');
    switch (rota) {
      case 'decisoes': return json(200, await registar(env, dono, d));
      case 'decisoes/anular': return json(200, await anular(env, dono, d));
      case 'treino': return json(200, await treinar(env, dono + TREINO, d, vivos));
      case 'avisos': return json(200, await avisos(env, dono, d));
      case 'limites': return json(200, await guardarLimites(env, dono, d));
      case 'licoes':
        if (!LICOES.some(l => l.id === d.id)) mau('Lição desconhecida.');
        await env.DB.prepare('insert or ignore into cripto_licoes(dono, id, concluida_em) values(?,?,?)').bind(dono, d.id, lisboa(Date.now()).slice(0, 10)).run();
        return json(200, { ok: true });
      default: return json(404, { erro: 'Não encontrado.' });
    }
  } catch (e) {
    if (e.status) return json(e.status, { erro: e.message });
    if (e instanceof SyntaxError) return json(400, { erro: 'Pedido inválido.' });
    console.error(rota, e.message);
    return json(502, { erro: 'Não consegui obter os dados agora. Tenta daqui a pouco.' });
  }
}
function decodificar(v) { try { return decodeURIComponent(v || ''); } catch { return ''; } }  // os cabeçalhos HTTP não aceitam acentos
