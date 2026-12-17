// Crypto Mentor na Cloudflare: o plano de cada pessoa e a análise publicada pelo GitHub, tudo na D1. Só fala com o ntfy.sh, para os avisos:
// a Binance recusa pedidos da Cloudflare (403), por isso os preços do momento vêm do telemóvel, no cabeçalho x-precos.
// Modo manual assistido: não existe aqui código que envie ordens, nem chave nenhuma da Binance.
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
const LIMITES = { capital_inicial: 100, max_por_operacao: 20, exposicao_max: 60, perda_max_por_operacao: 2, perda_max_mensal: 10,
                  max_operacoes_semana: 3, comissao_pct: 0.4 };
const NOMES_LIMITES = { capital_inicial: 'O capital inicial', max_por_operacao: 'O máximo por compra', exposicao_max: 'O máximo investido',
  perda_max_por_operacao: 'A perda máxima por compra', perda_max_mensal: 'A perda máxima por mês', max_operacoes_semana: 'O número de operações', comissao_pct: 'A comissão' };
export const MODOS = {
  manual: { nome: 'Manual assistido', descricao: 'Análise, simulação e registo. Todas as ordens são colocadas por ti na tua plataforma.' },
  semiautomatico: { nome: 'Semiautomático', descricao: 'A aplicação prepara propostas; cada uma só segue após confirmação individual.' },
  automatico: { nome: 'Automático', descricao: 'Estratégias documentadas a correr dentro de limites. Desativado por defeito.' },
};
const MINIMO_ORDEM = 5, DIAS = 864e5, HORAS_VALIDA = 12;

const mau = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
export const eur = x => {
  const d = Math.abs(x) >= 1 || x === 0 ? 2 : Math.abs(x) >= 0.01 ? 4 : 8;  // moedas baratas precisam de mais casas
  return x.toLocaleString('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' €';
};
const soma = xs => xs.reduce((a, b) => a + b, 0);
const r2 = x => Math.round(x * 100) / 100;
const lisboa = t => new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Lisbon' }).replace(' ', 'T');  // AAAA-MM-DDTHH:MM:SS
const dias = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DIAS);
const mais = (dia, n) => new Date(Date.parse(dia) + n * DIAS).toISOString().slice(0, 10);

function validarPar(par) {
  if (!/^[A-Z0-9]{2,15}EUR$/.test(par)) mau('Moeda inválida: escreve-a com EUR no fim (ex.: BTCEUR).');
  const base = par.slice(0, -3);
  if (!['JUP', 'SYRUP'].includes(base) && /.(UP|DOWN|BULL|BEAR)$/.test(base)) mau(`${par} é um token alavancado: proibido nesta fase.`);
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
    if (falta > 1e-9) mau(`Em ${d.data.slice(0, 10)} venderias ${String(d.quantidade).replace('.', ',')} ${d.par.slice(0, -3)} sem os ter comprado antes.`);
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
export function montantePorRisco(lim, c, queda, ...tetos) {
  const m = Math.min(perdaAceite(lim, c) / (queda + 2 * lim.comissao_pct / 100), lim.max_por_operacao, lim.exposicao_max - c.investido,
                     lim.capital_inicial + c.realizado - c.investido, ...tetos);
  return m >= MINIMO_ORDEM ? Math.floor(m * 100) / 100 : 0;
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
    for (const par in qtds) { ultimo[par] = velas[par]?.[dia] ?? ultimo[par]; v += qtds[par] * ultimo[par] * (1 - lim.comissao_pct / 100); }
    serie.push({ data: dia, valor: r2(v) });
  }
  return serie;
}

export function periodico(fechos, montante, semanas, taxa) {
  let qtd = 0, pior = 0;
  const serie = [];
  for (let s = 0; s < semanas; s++) {
    qtd += montante * (1 - taxa) / fechos[s * 7];
    const investido = montante * (s + 1), valor = qtd * fechos[s * 7] * (1 - taxa);
    pior = Math.min(pior, valor - investido);
    serie.push({ semana: s + 1, investido, valor: r2(valor) });
  }
  const total = montante * semanas, final = fechos.at(-1), aos = qtd * final * (1 - taxa), uma = total * (1 - taxa) / fechos[0] * final * (1 - taxa);
  return { investido: total, compras: semanas, periodico: { valor_final: r2(aos), resultado: r2(aos - total), pior_momento: r2(Math.min(pior, aos - total)) },
           de_uma_vez: { valor_final: r2(uma), resultado: r2(uma - total) }, serie,
           nota: 'Resultados passados não garantem resultados futuros. Serve para perceber o efeito do momento de entrada e dos custos.' };
}

// ---------- dados ----------

// Análise publicada pelo sync.py: 'base', 'noticias', 'oportunidades' e 'fechos:PAR' ([[dia, fecho], ...]).
async function analise(env, ...chaves) {
  const r = await env.DB.prepare(`select chave, valor from cripto_analise where chave in (${chaves.map(() => '?').join(',') || 'null'})`).bind(...chaves).all();
  const a = Object.fromEntries(r.results.map(x => [x.chave, JSON.parse(x.valor)]));
  if (a.base) a.base.velha = Date.now() - Date.parse(a.base.gerado) > HORAS_VALIDA * 36e5;  // análise parada: não serve para decidir
  return a;
}
// Preços do momento enviados pelo telemóvel; só entram nas contas de quem os envia.
function lerPrecos(texto) {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(texto || '{}')).filter(([, v]) => Array.isArray(v) && v.length === 2 && v.every(x => Number.isFinite(x) && x >= 0)).map(([p, [bid, ask]]) => [p, { bid, ask }]));
  } catch { return {}; }
}
// Se faltar algum preço do momento, usa o da última análise, e a app diz de que horas é.
function livros(base, pares, vivos) {
  const p = {};
  let de = null;
  for (const m of base?.mercados || []) if (pares.includes(m.par)) {
    if (Object.hasOwn(vivos, m.par)) p[m.par] = vivos[m.par];
    else { p[m.par] = { bid: m.preco, ask: m.preco }; de = base.gerado; }
  }
  return { de, p };
}

async function ler(env, dono) {
  const [d, l] = await Promise.all([
    env.DB.prepare('select * from cripto_decisoes where dono=? order by data, id').bind(dono).all(),
    env.DB.prepare('select chave, valor from cripto_config where dono=?').bind(dono).all()]);
  const todas = d.results, decs = todas.filter(x => !x.anulada), agora = lisboa(Date.now());
  const lim = { ...LIMITES, ...Object.fromEntries(l.results.map(x => [x.chave, x.valor])) };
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
    const p = { par, ...c.abertas[par] }, bid = L.p[par]?.bid;
    if (!(bid > 0)) { sem.push(par.slice(0, -3)); return p; }  // uma moeda sem preço não pode esconder as outras
    const valor = p.quantidade * bid * (1 - lim.comissao_pct / 100);
    aberto += valor - p.custo;
    return { ...p, preco_atual: bid, valor_liquido: valor, resultado_eur: valor - p.custo };
  });
  const erros = [];
  if (sem.length) erros.push(`Sem preço atual para ${sem.join(', ')}: conta pelo que pagaste e o preço de saída não está a ser vigiado.`);
  if (L.de) erros.push(`Sem preços deste momento: estes são das ${lisboa(L.de).slice(11, 16)} de ${lisboa(L.de).slice(8, 10)}/${lisboa(L.de).slice(5, 7)}.`);
  const lidas = await env.DB.prepare('select count(*) as n from cripto_licoes where dono=?').bind(dono).first();
  return {
    modo: { id: 'manual' }, modos: MODOS, limites: lim,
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
    const m = b?.mercados.find(y => y.par === x.par), a = m?.analise, nome = x.par.slice(0, -3);
    if (x.preco_atual && x.stop && x.preco_atual <= x.stop) poe('alta', `${nome}: o preço (${eur(x.preco_atual)}) chegou ao preço a que decidiste sair (${eur(x.stop)}). Revê a posição como planeaste.`, 'saida:' + nome);
    else if (x.preco_atual && x.stop && x.preco_atual <= x.stop * 1.03) poe('media', `${nome}: está a menos de 3 % do preço a que decidiste sair (${eur(x.stop)}).`, 'perto:' + nome);
    if (a?.media50 && a.fecho < a.media50) poe('media', `${nome}: fechou abaixo do preço médio dos últimos 50 dias. Nas regras da app, isto é sinal de saída.`, 'media50:' + nome);
    if (!x.stop) poe('media', `${nome}: não definiste a que preço sais se correr mal.`);
    if (m?.delisting || n.itens.some(i => i.tema === 'Delisting na Binance' && i.teus_ativos.includes(nome))) poe('alta', `A Binance anunciou a saída de ${nome}. Revê a posição antes da data indicada.`, 'delisting:' + nome);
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
  const nov = novidades(n, Object.keys(c.abertas).map(p => p.slice(0, -3))), p = await estadoPlano(env, dono, b, e, vivos);
  const banca = p.capital.disponivel + soma(p.posicoes.map(x => x.valor_liquido ?? x.custo)), pausa = verificarLimites(lim, c, 0);
  let crit = null;
  if (b && !b.velha) {
    crit = { mercado_a_subir: b.mercado_a_subir, comissao_teste: b.comissao_teste, ativos: b.mercados.map(m => {
      const a = m.analise, preco = L.p[m.par]?.ask || m.preco, r = { par: m.par, base: m.base, preco, var24h: m.var24h, estado: a.estado, motivos: a.motivos };
      if (!a.regras) return r;
      const se = montantePorRisco(lim, c, a.queda);
      return { ...r, regras: a.regras, passado: a.passado, media50: a.media50, stop: preco * (1 - a.queda), montante: a.estado === 'cumpre' && !pausa.length ? se : 0, montante_se_cumprisse: se,
               intervalo7: { baixo: preco * (1 - a.queda), alto: preco / (1 - a.queda) } };
    }) };
    const ordem = { cumpre: 0, esperar: 1, evitar: 2 }, certas = a => (a.regras || []).filter(r => r.ok).length;
    crit.ativos.sort((x, y) => ordem[x.estado] - ordem[y.estado] || certas(y) - certas(x));
  }
  const pares = [...new Set(decs.filter(d => d.tipo !== 'nao_operar').map(d => d.par))].slice(-30), f = await analise(env, ...pares.map(x => 'fechos:' + x));
  const series = Object.fromEntries(pares.map(x => [x, Object.fromEntries(f['fechos:' + x] || [])]));
  const serie = evolucao(lim, decs, series, agora.slice(0, 10));
  serie.at(-1).valor = r2(banca);
  const perda = perdaAceite(lim, c);
  return { banca: { atual: banca, inicial: lim.capital_inicial, investido: c.investido, disponivel: p.capital.disponivel, serie }, limites: lim, perdas_mes: c.perdas_mes,
           operacoes_7d: c.operacoes_7d, criterios: crit, perda_aceite: perda, risco_pct: banca > 0 ? perda / banca : 0, contexto: b?.contexto || {}, atualizado: b?.gerado || null, precos_de: L.de,
           alertas: alertas(p, b, nov), noticias: nov.itens.filter(i => i.importancia === 'alta').sort((x, y) => !!y.teus_ativos.length - !!x.teus_ativos.length || (y.data || '').localeCompare(x.data || '')).slice(0, 5),
           bloqueios: pausa, primeira_vez: !e.todas.length };
}

// ---------- avisos no telemóvel (ntfy.sh, como no Bigodds) ----------

// O que enviar agora. Cada aviso vai uma vez; só o preço de saída se repete, de 24 em 24 h, enquanto durar.
// De noite (22h-8h) só segue o que é urgente; o resto espera pela manhã. h: resposta de hoje(); vistos: {chave: {enviado, ultimo}}.
export function avisosNovos(h, vistos, agora, hora) {
  const urgente = a => /^(saida|delisting):/.test(a.chave);
  const lista = h.alertas.filter(a => a.chave).map(a => ({ ...a, urgente: urgente(a), titulo: urgente(a) ? 'Crypto Mentor: urgente' : 'Crypto Mentor' }));
  if (h.criterios && !h.bloqueios.length) for (const a of h.criterios.ativos.filter(a => a.estado === 'cumpre' && a.montante))
    lista.push({ chave: 'regras:' + a.base, titulo: 'Crypto Mentor', texto: `${a.base} passou a cumprir as regras. Não garante ganho: vê na app o risco e quanto pôr, no máximo, antes de decidir.` });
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
export async function enviarAviso(canal, a) {
  const r = await fetch('https://ntfy.sh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ topic: canal, title: a.titulo, message: a.texto, priority: a.urgente ? 5 : 3, click: 'https://crypto-mentor.pages.dev/' }) });
  if (!r.ok) throw new Error('ntfy ' + r.status);
}
async function avisos(env, dono, d) {
  const antes = await env.DB.prepare('select ativo, canal from cripto_avisos where dono=?').bind(dono).first();
  if (!d) return { ativo: !!antes?.ativo, canal: antes?.canal || null, do_bigodds: !!antes?.canal?.startsWith('bigodds-') };
  let canal = antes?.canal, erro;
  if (d.ativo === true && !canal) {
    const b = await env.KV.get('ntfy:' + dono, 'json');  // quem já recebe os do Bigodds não precisa de configurar nada
    canal = b?.ativo && b.topic ? b.topic : 'crypto-mentor-' + [...crypto.getRandomValues(new Uint8Array(16))].map(x => 'abcdefghijklmnopqrstuvwxyz234567'[x % 32]).join('');
  }
  await env.DB.prepare('insert into cripto_avisos(dono, ativo, canal) values(?,?,?) on conflict(dono) do update set ativo=excluded.ativo, canal=excluded.canal').bind(dono, d.ativo === true ? 1 : 0, canal ?? null).run();
  if (d.ativo === true) try { await enviarAviso(canal, { titulo: 'Crypto Mentor ligada', texto: 'Teste: a partir de agora recebes aqui os avisos das tuas moedas, com a app fechada.' }); }
  catch { erro = 'Ficou ligado, mas a mensagem de teste não seguiu. Desliga e volta a ligar daqui a pouco.'; }
  return { ativo: d.ativo === true, canal: canal ?? null, do_bigodds: !!canal?.startsWith('bigodds-'), erro };
}

async function simular(env, dono, q, vivos) {
  const montante = Number(q.get('montante')), limite = q.get('preco') ? Number(q.get('preco')) : null, par = (q.get('par') || '').toUpperCase();
  if (!(montante > 0 && montante < 1e6) || (limite !== null && !(limite > 0 && limite < 1e9))) mau('Montante e preço têm de ser números positivos.');
  validarPar(par);
  const [{ base: b }, { lim, c }] = await Promise.all([analise(env, 'base'), ler(env, dono)]), m = b?.mercados.find(x => x.par === par), a = m?.analise;
  if (!m || !a.queda) mau('Não há dados suficientes para simular esta moeda.');
  if (m.delisting) mau(`A Binance anunciou a saída de ${m.base}: a simulação de compra está bloqueada.`);
  const L = livros(b, [par], vivos), { bid, ask } = L.p[par], taxa = lim.comissao_pct / 100;
  const preco = limite ? arredondarAbaixo(limite, m.filtros.tick) : ask;
  if (!(preco > 0 && bid > 0 && ask >= bid)) mau('Sem preço válido para esta moeda. Confirma o preço limite.');
  const qtd = arredondarAbaixo(montante / preco, m.filtros.step), gasto = qtd * preco, liq = qtd * (1 - taxa);  // a comissão sai da cripto recebida
  if (qtd < Number(m.filtros.min_qtd) || gasto < Number(m.filtros.min_total)) mau(`Montante abaixo do mínimo para ${m.base} (${eur(Number(m.filtros.min_total))}).`);
  const saida = (descricao, p) => { const v = liq * p * (1 - taxa); return { descricao, preco: p, valor_liquido: r2(v), resultado_eur: r2(v - gasto), resultado_pct: v / gasto - 1 }; };
  const ref = bid * preco / ask, stop = preco * (1 - a.queda), perda = gasto - liq * stop * (1 - taxa), aceite = perdaAceite(lim, c), avisos = [...m.avisos];
  if (L.de) avisos.push('Sem o preço deste momento: usei o da última análise.');
  if (perda > aceite * 1.02) {
    const max = montantePorRisco(lim, c, a.queda, montante);
    avisos.push(`Se correr mal e saíres ao preço definido, perdes cerca de ${eur(perda)}: mais do que os ${eur(aceite)} que aceitas perder. ${max ? `Para respeitar isso, põe no máximo ${eur(max)}.` : 'Nem a compra mínima respeita esse limite.'}`);
  }
  const falhas = verificarLimites(lim, c, gasto);
  return {
    par, cripto: m.base, tipo: `compra (${limite ? 'limite' : 'mercado'})`, quantidade: qtd, quantidade_recebida: Number(liq.toFixed(10)), preco_estimado: preco, exposicao_total_eur: r2(gasto),
    estado: b.velha ? 'esperar' : a.estado, regras_falhadas: (a.regras || []).filter(r => !r.ok).map(r => r.texto),
    custos: { comissao_compra_eur: Number((gasto * taxa).toFixed(4)), comissao_venda_estimada_eur: Number((gasto * taxa).toFixed(4)), spread_pct: (ask - bid) / ((ask + bid) / 2), comissao_pct: lim.comissao_pct },
    risco: { preco_stop: stop, perda_no_stop_eur: r2(perda), preco_equilibrio: gasto / (liq * (1 - taxa)), alertas: avisos, cenarios: [
      saida('Subida típica em 7 dias', ref / Math.sqrt(1 - a.queda)), saida('Preço igual: só pagas custos', ref), saida('Descida típica em 7 dias', ref * Math.sqrt(1 - a.queda)),
      saida('Descida forte em 7 dias', ref * (1 - a.queda)), saida('Pior queda em 7 dias dos últimos 90 dias', ref * (1 + a.pior7))] },
    invalidacao: [`O preço desce até ${eur(stop)} (perdes cerca de ${eur(perda)}).`, `O dia fecha abaixo do preço médio dos últimos 50 dias (${eur(a.media50)}), se estava acima quando compraste.`],
    limites: { dentro: !falhas.length, falhas },
    guia: ['Usa uma plataforma autorizada na União Europeia (confirma no registo da CMVM ou da ESMA). Os preços daqui são da Binance: noutra plataforma variam um pouco.',
      `Na negociação à vista (Spot), procura ${m.base}/EUR. Não uses margem, futuros nem alavancagem.`, `Escolhe Comprar, ordem «${limite ? `Limite», preço ${eur(preco)}` : 'Mercado»'}.`,
      `Montante: ${eur(gasto)} (cerca de ${String(qtd).replace('.', ',')} ${m.base}).`, 'Antes de confirmar, vê a comissão. Se for maior do que a desta simulação, o resultado piora.',
      `Cria logo a ordem de venda (stop) em ${eur(stop)}, ou pelo menos um alerta de preço.`, 'Regista aqui a operação com o preço e a comissão que pagaste.'],
    fontes: [{ fonte: 'Binance, dados públicos', obtido_em: L.de || new Date().toISOString() }, { fonte: 'Análise da Crypto Mentor', obtido_em: b.gerado }],
  };
}

// ---------- escrita ----------

// Dois pedidos ao mesmo tempo não passam ambos: só grava se nada mudou desde que as regras foram verificadas.
const VERSAO = '(select count(*) + coalesce(sum(anulada), 0) from cripto_decisoes where dono=?) = ?';
const gravado = r => { if (!(r.meta?.changes ?? r.changes)) mau('Houve outro registo ao mesmo tempo: atualiza e confirma antes de repetir.', 409); };

async function registar(env, dono, d) {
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
  let quantidade = 0, preco = 0, comissao = 0, stop = null, avisos = [];
  if (tipo !== 'nao_operar') {
    quantidade = numero(d.quantidade, 'a quantidade'); preco = numero(d.preco, 'o preço'); comissao = numero(d.comissao_eur, 'a comissão', false) || 0;
    if (!(quantidade > 0 && preco > 0 && comissao >= 0)) mau('A quantidade e o preço têm de ser positivos.');
    if (comissao > quantidade * preco * 0.05) mau('Comissão acima de 5 % do valor: confirma se a escreveste em euros.');
    if (tipo === 'compra') {
      stop = numero(d.stop, 'o preço de saída', false);
      if (stop !== null && !(stop > 0 && stop < preco)) mau('O preço de saída tem de ser abaixo do preço de compra.');
      avisos = verificarLimites(lim, c, quantidade * preco + comissao);  // regista na mesma (a compra já aconteceu), mas assinala
      if (stop === null) avisos.push('Não definiste a que preço sais se correr mal: decide-o já.');
    }
    const nova = { data, tipo, par, quantidade, preco, comissao_eur: comissao, stop };
    fifo([...decs, nova].sort((x, y) => x.data < y.data ? -1 : x.data > y.data ? 1 : 0));  // recusa vender o que não havia nessa data
  }
  const ha2min = lisboa(Date.now() - 12e4);
  if (decs.some(x => x.data === data && x.tipo === tipo && x.par === par && x.quantidade === quantidade && x.preco === preco && x.registado_em >= ha2min))
    mau('Este registo acabou de ser guardado: não o gravei duas vezes.');
  const sim = d.simulacao && typeof d.simulacao === 'object' ? JSON.stringify(d.simulacao).slice(0, 8000) : null;
  gravado(await env.DB.prepare(`insert into cripto_decisoes(dono, data, tipo, par, quantidade, preco, comissao_eur, justificacao, simulacao, alertas, stop, registado_em)
    select ?,?,?,?,?,?,?,?,?,?,?,? where ${VERSAO}`).bind(dono, data, tipo, par, quantidade, preco, comissao, porque, sim, JSON.stringify(avisos), stop, agora, dono, versao).run());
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
  for (const k in LIMITES) if (typeof lim[k] !== 'number' || !Number.isFinite(lim[k]) || lim[k] <= 0) mau(`${NOMES_LIMITES[k]} tem de ser um número positivo.`);
  if (lim.capital_inicial > TETO_CAPITAL) mau(`O capital inicial não pode passar de ${TETO_CAPITAL} €.`);
  if (!(lim.max_por_operacao <= lim.exposicao_max && lim.exposicao_max <= lim.capital_inicial)) mau('O máximo por compra não pode passar o máximo investido, e este não pode passar o capital inicial.');
  if (lim.perda_max_por_operacao > lim.max_por_operacao) mau('A perda máxima por compra não pode ser maior do que a própria compra.');
  if (lim.comissao_pct >= 5) mau('Comissão irrealista: indica a percentagem (ex.: 0,4).');
  await env.DB.batch(Object.keys(LIMITES).map(k => env.DB.prepare('insert or replace into cripto_config(dono, chave, valor) values(?,?,?)').bind(dono, k, lim[k])));
  return { ok: true };
}

// ---------- exportações (Excel PT: ponto e vírgula, vírgula decimal, acentos com BOM) ----------

const n = (x, casas = 2) => x.toFixed(casas).replace('.', ',');
const celula = v => { const s = String(v ?? ''), t = /^[=+\-@\t\r]/.test(s) && !/^-?[\d,]+$/.test(s) ? "'" + s : s; return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };  // o Excel não executa texto como fórmula
const csv = ls => '﻿' + ls.map(l => l.map(celula).join(';')).join('\r\n') + '\r\n';
export function csvIrs(decs) {
  const ls = [['Data de venda', 'Ativo', 'Par', 'Quantidade', 'Data de aquisição', 'Valor de aquisição (€, c/ comissão)', 'Valor de realização (€, líquido de comissão)', 'Resultado (€)', 'Dias detido', 'Regra geral']];
  for (const v of fifo(decs).vendas) for (const p of v.partes)
    ls.push([v.data.slice(0, 10), v.par.slice(0, -3), v.par, n(p.quantidade, 8), p.data_compra.slice(0, 10), n(p.custo), n(p.receita), n(p.receita - p.custo), p.dias,
             p.dias >= 365 ? 'Excluído de tributação (detido 365 dias ou mais)' : 'Tributável (28 % ou englobamento)']);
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
  const vivos = lerPrecos(request.headers.get('x-precos'));
  try {
    if (request.method === 'GET') switch (rota) {
      case 'pares': return json(200, ((await analise(env, 'base')).base?.mercados || []).map(m => m.par));
      case 'hoje': return json(200, await hoje(env, dono, vivos));
      case 'plano': return json(200, await estadoPlano(env, dono, (await analise(env, 'base')).base, await ler(env, dono), vivos));
      case 'mercado': { const { base: b, noticias: nt } = await analise(env, 'base', 'noticias');
        if (!b) mau('Ainda sem análise: a primeira corre dentro de 30 minutos.', 503);
        return json(200, { atualizado: b.gerado, contexto: b.contexto, mercados: b.mercados.map(({ analise, filtros, ...m }) => m), listagens: (nt?.itens || []).filter(i => i.tema === 'Nova listagem na Binance').slice(0, 8) }); }
      case 'noticias': { const [a, e] = await Promise.all([analise(env, 'noticias'), ler(env, dono)]); return json(200, novidades(a.noticias, Object.keys(e.c.abertas).map(p => p.slice(0, -3)))); }
      case 'oportunidades': return json(200, (await analise(env, 'oportunidades')).oportunidades || mau('Ainda sem análise: a primeira corre dentro de 30 minutos.', 503));
      case 'avisos': return json(200, await avisos(env, dono));
      case 'simular': return json(200, await simular(env, dono, url.searchParams, vivos));
      case 'periodico': {
        const par = url.searchParams.get('par') || '', m = Number(url.searchParams.get('montante')), s = Number(url.searchParams.get('semanas'));
        validarPar(par);
        if (!(m >= 1 && m <= 1000 && Number.isInteger(s) && s >= 4 && s <= 104)) mau('Montante entre 1 € e 1000 € por semana; período entre 4 e 104 semanas.');
        const f = ((await analise(env, 'fechos:' + par))['fechos:' + par] || []).slice(-(s * 7 + 1)).map(v => v[1]);
        if (f.length < s * 7 + 1) mau('Esta moeda não tem histórico suficiente para esse período.');
        return json(200, periodico(f, m, s, (await ler(env, dono)).lim.comissao_pct / 100)); }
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
