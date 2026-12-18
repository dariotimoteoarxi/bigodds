const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v, min, max = min) => Number(v).toLocaleString('pt-PT', {minimumFractionDigits: min, maximumFractionDigits: max});
const eur = (v, d = 2) => v == null ? '—' : num(Math.abs(v) < 0.5 * 10 ** -d ? 0 : v, d) + ' €';
const preco = v => v == null ? '—' : v < 0.01 ? num(v, 2, 8) + ' €' : eur(v, v < 1 ? 4 : 2);
const qtd = v => num(v, 0, 8);
const pct = (v, d = 1) => v == null ? '—' : (v > 0 ? '+' : '') + num(v * 100, d) + ' %';
const cls = v => v > 0.004 ? 'ganho' : v < -0.004 ? 'perda' : '';
const lista = xs => xs.length ? '<ul>' + xs.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : '<p class="muted">Nada a assinalar.</p>';
const fontes = fs => `<p class="fontes">Fontes: ${fs.map(f => `${esc(f.fonte)}, ${new Date(f.obtido_em).toLocaleString('pt-PT')}`).join('; ')}</p>`;
// «42.406» é ambíguo (milhares ou decimais?): devolve NaN e o ecrã pede para corrigir.
const lerNum = t => { t = String(t).trim(); return !t || /^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t) ? NaN : Number(t.replace(',', '.')); };
const NOMES = {BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'XRP', ADA: 'Cardano', BNB: 'BNB', DOGE: 'Dogecoin', LTC: 'Litecoin', TRX: 'Tron', LINK: 'Chainlink', DOT: 'Polkadot', AVAX: 'Avalanche', SUI: 'Sui', XLM: 'Stellar', NEAR: 'Near', BCH: 'Bitcoin Cash', SHIB: 'Shiba Inu'};
const CLASSES = {cripto: 'Cripto', etf: 'Fundos (ETF)', acoes: 'Ações', materias: 'Ouro e matérias-primas'};
const sigla = par => par.replace(/\.?EUR$/, '');
const nome = (b, n) => n && n !== b ? `${esc(n)} <span class="muted">${esc(b)}</span>` : NOMES[b] ? `${NOMES[b]} <span class="muted">${esc(b)}</span>` : esc(b);
let simAnexada = null;

// A palavra-passe fica só neste aparelho (a mesma do Bigodds). Vai codificada porque os cabeçalhos não aceitam acentos.
const cofre = {ler: () => { try { return localStorage.getItem('chave') || ''; } catch { return ''; } }, guardar: v => { try { v ? localStorage.setItem('chave', v) : localStorage.removeItem('chave'); } catch { /* navegação privada */ } }};
async function pedir(url, opcoes = {}) {
  let r;
  try { r = await fetch(url, {...opcoes, headers: {...opcoes.headers, 'x-chave': encodeURIComponent(cofre.ler())}}); }
  catch { throw new Error('Sem ligação à internet. Tenta outra vez.'); }
  if (r.status === 401) { document.body.classList.add('fora'); $('#entrar').hidden = false; }
  return r;
}
async function api(url, body) {
  const r = await pedir(url, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'O servidor não respondeu como esperado.');
  return j;
}

// Mostra o carregamento e, se falhar, o erro com um botão para repetir.
async function carregar(alvo, fn) {
  const el = $(alvo);
  if (!el.innerHTML.trim()) el.innerHTML = '<p class="muted">A carregar…</p>';
  try { await fn(el); rotularTabelas(); }
  catch (e) {
    el.innerHTML = `<div class="cartao"><p class="perda">${esc(e.message)}</p><button class="secundario">Tentar de novo</button></div>`;
    el.querySelector('button').onclick = () => { el.innerHTML = ''; carregar(alvo, fn); };
  }
}

// No telemóvel cada linha vira um cartão: cada célula leva o nome da coluna (ver app.css).
function rotularTabelas() {
  document.querySelectorAll('table').forEach(t => {
    const nomes = [...t.querySelectorAll('tr:first-child th')].map(th => th.textContent);
    t.querySelectorAll('tr').forEach(tr => [...tr.children].forEach((td, i) => td.tagName === 'TD' && (td.dataset.label = nomes[i] || '')));
  });
}

const VISTAS = {hoje: () => carregarHoje(), mercado: () => carregarMercado(), oportunidades: () => carregarOport(), trading: () => carregarTrading(), plano: () => carregarPlano(), registar: () => prepararRegisto(), aprender: () => carregarLicoes()};
function mostrar(vista, empurrar = true) {
  if (!VISTAS[vista]) vista = 'hoje';
  document.querySelectorAll('.vista').forEach(s => s.hidden = s.id !== vista);
  document.querySelectorAll('nav button').forEach(b => {
    const ativo = b.dataset.vista === (vista === 'registar' ? 'plano' : vista);
    b.classList.toggle('ativo', ativo);
    ativo ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  });
  if (empurrar) history.pushState(null, '', '#' + vista);
  scrollTo(0, 0);
  return VISTAS[vista]();
}
addEventListener('popstate', () => mostrar(location.hash.slice(1), false));
document.addEventListener('click', e => {
  const b = e.target.closest('[data-vista], [data-ir]');
  if (b) Promise.resolve(mostrar(b.dataset.vista || b.dataset.ir)).then(() => { b.dataset.alvo && $(b.dataset.alvo).scrollIntoView(); if (b.dataset.pre) { for (const [k, v] of Object.entries(JSON.parse(b.dataset.pre))) F[k].value = v; ajustarTipo(); } });
});

// Gráfico de linhas simples com leitura ao passar o dedo ou o rato.
function grafico(el, series, rotulos, fmt, marcas = []) {
  const L = 600, A = 150, todos = series.flatMap(s => s.valores);
  let min = Math.min(...todos), max = Math.max(...todos);
  const folga = (max - min || Math.abs(max) * 0.1 || 1) * 0.12; min -= folga; max += folga;
  const n = rotulos.length, x = i => n > 1 ? i / (n - 1) * L : L / 2, y = v => A - (v - min) / (max - min) * A;
  el.className = 'grafico'; el.tabIndex = 0; el.setAttribute('role', 'img');
  el.setAttribute('aria-label', series.map(s => `${s.nome}: de ${fmt(s.valores[0])} a ${fmt(s.valores.at(-1))}`).join('; '));
  el.innerHTML = `${series.length > 1 ? `<div class="legenda">${series.map(s => `<span><i class="${s.classe}"></i>${esc(s.nome)}</span>`).join('')}${marcas.length ? '<span><i class="marca entrou"></i>Entrou</span><span><i class="marca saiu"></i>Saiu</span>' : ''}</div>` : ''}
    <div class="plano"><svg viewBox="0 0 ${L} ${A}" preserveAspectRatio="none" aria-hidden="true">
      ${series.map(s => `<polyline class="${s.classe}" points="${s.valores.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>`).join('')}
      <line class="mira" y1="0" y2="${A}" hidden></line></svg>${marcas.map(m => `<i class="marca ${m.classe}" style="left:${x(m.i) / L * 100}%;top:${y(m.v) / A * 100}%"></i>`).join('')}</div>
    <div class="eixo"><span>${esc(rotulos[0])}</span><span class="leitura"></span><span>${esc(rotulos.at(-1))}</span></div>`;
  const mira = el.querySelector('.mira'), leitura = el.querySelector('.leitura'), svg = el.querySelector('svg');
  let atual = n - 1;
  const ler = i => {
    atual = Math.max(0, Math.min(n - 1, i));
    mira.removeAttribute('hidden'); mira.setAttribute('x1', x(atual)); mira.setAttribute('x2', x(atual));
    leitura.textContent = `${rotulos[atual]}: ` + series.map(s => (series.length > 1 ? s.nome + ' ' : '') + fmt(s.valores[atual])).join(', ');
  };
  svg.onpointermove = svg.onpointerdown = e => { const r = svg.getBoundingClientRect(); ler(Math.round((e.clientX - r.left) / r.width * (n - 1))); };
  el.onkeydown = e => { if (e.key === 'ArrowLeft') ler(atual - 1); if (e.key === 'ArrowRight') ler(atual + 1); };
}
const dia = s => new Date(s).toLocaleDateString('pt-PT', {day: 'numeric', month: 'short'});

const ESTADOS = {cumpre: 'Passa nas regras', esperar: 'Esperar', evitar: 'Evitar'};
const medidor = (t, v, max, f) => `<div class="medidor"><div><span>${t}</span><span class="num">${f(v)} de ${f(max)}</span></div>
  <div class="barra"><div class="${v >= max ? 'cheia' : ''}" style="width:${Math.min(100, 100 * v / max)}%"></div></div></div>`;

function noticiasHtml(itens) {
  return itens.length ? itens.map(i => `<article class="noticia">
    <a href="${/^https:\/\//.test(i.link) ? esc(i.link) : '#'}" target="_blank" rel="noopener noreferrer">${esc(i.titulo)}</a>
    <div class="muted">${esc(i.tema)}, ${esc(i.fonte)}${i.data ? ', ' + dia(i.data) : ''}${i.ativos.length ? ', ' + esc(i.ativos.slice(0, 4).join(' ')) : ''}${i.teus_ativos?.length ? ' <span class="estado atencao">Tens este ativo</span>' : ''}</div></article>`).join('')
    : '<p class="muted">Sem notícias importantes neste momento.</p>';
}

function ativoHtml(a, K) {
  const t = a.passado;
  return `<details class="ativo"><summary>
      <span class="ativo-nome">${nome(a.base)}</span><span class="num">${preco(a.preco)} <span class="${cls(a.var24h)}">${pct(a.var24h)}</span></span>
      <span class="estado ${a.estado}">${ESTADOS[a.estado]}</span></summary>
    ${a.motivos.length ? lista(a.motivos) : ''}
    ${a.regras ? `<ul class="regras">${a.regras.map(r => `<li class="${r.ok ? 'sim' : 'nao'}"><strong>${r.ok ? 'Sim' : 'Não'}</strong> ${esc(r.texto)}</li>`).join('')}</ul>
      <dl class="num"><dt>Quanto pôr, no máximo</dt><dd>${a.estado === 'cumpre' ? (a.montante ? eur(a.montante) : '0 € (compras em pausa ou valor abaixo do mínimo)') : `0 € agora (${eur(a.montante_se_cumprisse)} se passasse)`}</dd>
      <dt>Vende se descer até</dt><dd>${preco(a.stop)}</dd>
      <dt>Ou se fechar o dia abaixo de</dt><dd>${preco(a.media50)}</dd>
      <dt>Pode variar, em 7 dias</dt><dd>${preco(a.intervalo7.baixo)} a ${preco(a.intervalo7.alto)}</dd></dl>
      ${t ? `<p><strong>Se tivesses seguido estas regras</strong> nos últimos ${t.dias} dias, já com custos (${num(K.comissao_teste, 1)} % de comissão), o dinheiro posto nesta moeda teria dado <span class="${cls(t.resultado)}">${pct(t.resultado, 0)}</span> em ${t.operacoes} operações, ${t.acerto == null ? 'nenhuma fechada' : num(t.acerto * 100, 0) + ' % com ganho'}. A maior queda pelo caminho foi ${pct(t.pior_queda, 0)}. Se tivesses só comprado e guardado: <span class="${cls(t.comprar_e_manter)}">${pct(t.comprar_e_manter, 0)}</span>.</p>` : ''}
      <p class="muted">Ninguém sabe para que lado o preço vai. A variação é calculada pelas oscilações recentes e pode ser ultrapassada.</p>
      <button class="secundario" data-simular="${esc(a.par)}" data-montante="${a.montante_se_cumprisse || ''}">Analisar e simular</button>` : ''}</details>`;
}

const RISCOS = {baixo: 'Risco baixo', medio: 'Risco médio', alto: 'Risco alto'};
const guardarTexto = g => `Comprar e guardar durante ${num(g.anos, 0)} anos teria dado <span class="${cls(g.resultado)}">${pct(g.resultado, 0)}</span> (${pct(g.por_ano)} por ano), sem contar dividendos. Pelo caminho chegou a cair ${pct(-g.pior_queda, 0).replace('+', '')}.`;
// Ações, fundos e matérias-primas: sem «passa nas regras», porque nenhuma regra de longo prazo bateu guardar no teste.
function bolsaHtml(a) {
  if (!a.guardar) return `<details class="ativo"><summary><span class="ativo-nome">${nome(a.base, a.nome)}</span><span class="num">${preco(a.preco)}</span><span class="estado evitar">Sem dados</span></summary>${lista(a.motivos)}</details>`;
  return `<details class="ativo"><summary>
      <span class="ativo-nome">${nome(a.base, a.nome)}</span><span class="num">${preco(a.preco)} <span class="${cls(a.var24h)}">${pct(a.var24h)}</span></span>
      <span class="estado ${a.risco === 'alto' ? 'evitar' : a.risco === 'medio' ? 'atencao' : 'cumpre'}">${RISCOS[a.risco]}</span></summary>
    ${a.motivos.length ? `<p>${a.motivos.map(esc).join(' ')}</p>` : ''}
    <p>${guardarTexto(a.guardar)} O passado não garante o futuro.</p>
    <dl class="num"><dt>Quanto pôr, no máximo</dt><dd>${a.montante ? eur(a.montante) : '0 €'}</dd><dt>Vende se descer até</dt><dd>${preco(a.stop)}</dd><dt>Código ISIN</dt><dd>${esc(a.isin)}</dd><dt>Preço de</dt><dd>${dia(a.dia)}</dd></dl>
    ${!a.montante && a.comissao ? `<p class="aviso">Com ${eur(a.comissao)} de comissão por ordem, uma compra pequena não compensa. Se a tua corretora cobra menos, muda isso em Plano, Alterar limites.</p>` : ''}
    <button class="secundario" data-simular="${esc(a.par)}" data-classe="${a.classe}" data-montante="${a.montante || ''}">Analisar e simular</button></details>`;
}

const carregarHoje = () => carregar('#hoje-corpo', async el => {
  const [h, T] = await Promise.all([api('/api/hoje'), api('/api/trading').catch(() => null)]), B = h.banca, K = h.criterios, dif = B.atual - B.inicial;
  const moedas = (K?.ativos || []).filter(a => a.classe === 'cripto'), por = e => moedas.filter(a => a.estado === e), ok = por('cumpre'), esp = por('esperar');
  const [titulo, texto] = !K ? ['Sem preços agora', 'A fonte de preços não respondeu. Não decidas nada sem preços atuais e tenta daqui a pouco.']
    : h.bloqueios.length ? ['Pausa nas compras', h.bloqueios.join(' ')]
    : ok.length ? [`${ok.length} ${ok.length === 1 ? 'moeda passa' : 'moedas passam'} nas regras`, 'Toca na moeda para veres porquê e quanto pôr, no máximo. Passar nas regras não garante ganho.']
    : ['Esperar', `Na cripto, hoje nenhuma moeda passa nas regras.${K.mercado_a_subir ? '' : ' O mercado da cripto está em queda.'} Não comprar também protege o teu dinheiro.`];
  const s = h.contexto.sentimento;
  // O essencial primeiro, em palavras simples (pedido a 18/12/2026); tudo o resto fica fechado em «Ver tudo o resto».
  const R = h.real, A = h.alertas.filter(a => !a.chave?.startsWith('real:')), moeda = o => NOMES[o.base] || o.base;
  const tens = (R?.lista || []).filter(o => o.tens >= 0.01), fora = (R?.lista || []).filter(o => o.tens < 0.01 && !o.acao), posto = tens.reduce((a, o) => a + o.tens, 0), ganho = tens.reduce((a, o) => a + o.tens - o.custo, 0), quanto = v => Math.abs(v) < 0.005 ? 'menos de 1 cêntimo' : eur(Math.abs(v), 2);
  const falta = o => o.entrar ? o.entrar / o.preco - 1 : 0, C = R?.cambio, naMexc = o => C ? `${o.base}/${R.moeda}` : o.mexc.replace(/(EUR|USDT)$/, '/$1'), val = v => C ? `${num(v * C, 2)} ${R.moeda}` : eur(v, 2), pr = v => C ? `${num(v * C, v * C < 1 ? 4 : 2)} ${R.moeda}` : preco(v);
  // O botão leva o formulário já preenchido em euros; a pessoa só acerta a quantidade e o preço pelos da MEXC.
  const virg = v => String(Number(v.toPrecision(4))).replace('.', ','), compra = o => o.acao === 'comprar';
  const registar = o => `<p class="acoes"><button class="secundario" data-ir="registar" data-pre="${esc(JSON.stringify({ tipo: compra(o) ? 'compra' : 'venda', par: o.par, quantidade: virg(compra(o) ? o.montante / o.preco : o.tudo ? o.qtd : o.montante / o.preco), preco: virg(o.preco), stop: compra(o) && o.sl ? virg(o.sl) : '', justificacao: `Ordem da regra diária: ${compra(o) ? 'entrar' : 'sair'}.` }))}">Registar ${esc(moeda(o))}</button></p>`;
  // Passos vistos a funcionar na app da MEXC a 18/12/2026: o SL marcado na própria compra não ficou ativo; só a ordem de venda TP/SL à parte.
  const ordem = o => o.acao === 'comprar' ? `<div class="veredicto ganho">Entra: ${esc(moeda(o))}, com ${val(o.montante)}</div><p><strong>Na MEXC procura exatamente ${esc(naMexc(o))}, em Spot.</strong> Há nomes parecidos que são outra coisa.</p>
      <ol><li>Comprar, tipo Limite. No campo Total escreve ${val(o.montante).replace(/ .*/, '')}${C ? ` (são ${eur(o.montante, 2)})` : ''} e confirma.</li>
      <li>Com a compra feita, marca a venda automática: Vender, tipo TP/SL, preço de ativação ${pr(o.sl).replace(/ .*/, '')}, preço Mercado, e a quantidade toda que compraste. Não vende já: só dispara se o preço cair até aí.</li>
      <li>Em Ordens em aberto, o separador TP/SL deve mostrar (1).</li>
      <li>Toca em Registar. Os campos já vêm preenchidos em euros: acerta só a quantidade pela que a MEXC mostra e guarda.</li></ol>${registar(o)}`
    : `<div class="veredicto perda">Sai: ${esc(moeda(o))}, ${o.tudo ? 'vende tudo' : 'vende ' + val(o.montante)}</div>
      <ol><li>Na MEXC, em ${esc(naMexc(o))}: Ordens em aberto, separador TP/SL, Cancelar. Sem isto a moeda fica presa na venda automática.</li>
      <li>Vender, tipo Mercado, ${o.tudo ? 'a quantidade toda' : val(o.montante)}.</li>
      <li>Toca em Registar, acerta a quantidade e o preço pelos que a MEXC mostra e guarda.${o.tudo ? '' : ' Depois volta a marcar a venda automática para o que sobrou.'}</li></ol>${registar(o)}`;
  // Bolsa de Nova Iorque: 9h30 às 16h de lá, de segunda a sexta (não conta feriados). Fora dessas horas os tokens negoceiam, mas costumam custar mais.
  const ny = new Date(new Date().toLocaleString('en-US', {timeZone: 'America/New_York'})), hm = ny.getHours() * 60 + ny.getMinutes(), bolsaAberta = ny.getDay() >= 1 && ny.getDay() <= 5 && hm >= 570 && hm < 960;
  const tokens = R?.tokens || [], sinal = v => (v > 0 ? '+' : '') + num(v, 1) + ' %';
  const TESTES = {'Leitura do gráfico': 'A regra do teu dinheiro real', 'Leitura em 15 minutos': 'A mesma regra, de 15 em 15 minutos', 'Cripto': 'Outra regra, em várias moedas', 'Nasdaq': 'Bolsa americana, uma decisão por mês', 'Nasdaq TCT': 'A regra do curso TCT'};
  const robos = (T?.robos || []).toSorted((a, b) => (b.nome === 'Leitura do gráfico') - (a.nome === 'Leitura do gráfico'));
  el.innerHTML = `
    <article class="cartao escuro"><div class="r">Ordens de hoje, dinheiro real</div>
      ${!R ? '<div class="veredicto">Sem dados agora</div><p>Não consegui ler os preços. Não faças nada e volta daqui a pouco.</p>'
        : R.ordens.length ? `${R.ordens.map(ordem).join('')}`
        : `<div class="veredicto">Nenhuma. ${tens.length ? 'Manter.' : 'Ficar parado.'}</div><p>${tens.length ? 'O que tens continua a subir e nada novo começou.' : 'Nenhuma das 8 moedas sobe o suficiente para entrar. Recebes um aviso no telemóvel quando houver ordem.'}</p>`}
      ${R ? `<p class="r">Quem põe a ordem na MEXC és sempre tu. A cripto negoceia 24 horas, todos os dias. A regra decide uma vez por dia, com o preço da meia-noite.</p>` : ''}</article>
    ${A.length ? `<article class="cartao alertas"><h3>Precisa da tua atenção</h3><ul>${A.map(a => `<li><span class="estado ${a.nivel === 'alta' ? 'evitar' : 'atencao'}">${a.nivel === 'alta' ? 'Urgente' : 'Aviso'}</span> ${esc(a.texto)}</li>`).join('')}</ul></article>` : ''}
    ${R ? `<article class="cartao espaco"><h3>A tua carteira</h3>
      <dl class="num"><dt>Limite que escolheste</dt><dd>${eur(R.maximo, 2)}</dd><dt>Em moedas</dt><dd>${eur(posto, 2)}</dd><dt>Parado</dt><dd>${eur(Math.max(0, R.maximo - posto), 2)}</dd>${tens.length ? `<dt>${ganho >= 0 ? 'Estás a ganhar' : 'Estás a perder'}</dt><dd class="${cls(ganho)}">${quanto(ganho)}</dd>` : ''}${Math.abs(R.realizado) >= 0.005 ? `<dt>${R.realizado >= 0 ? 'Já ganho em vendas' : 'Já perdido em vendas'}</dt><dd class="${cls(R.realizado)}">${eur(Math.abs(R.realizado), 2)}</dd>` : ''}</dl>
      ${tens.length ? `<ul>${tens.map(o => `<li><strong>${esc(moeda(o))}: ${eur(o.tens, 2)}.</strong> <span class="${cls(o.tens - o.custo)}">${o.tens >= o.custo ? 'Ganha' : 'Perde'} ${quanto(o.tens - o.custo)} (${pct(o.tens / o.custo - 1)}) desde a compra.</span> ${o.sl ? `Sai de tudo se o dia fechar abaixo de ${preco(o.sl)} (${pct(o.sl / o.preco - 1)}).${C ? ` Na MEXC, o SL fica em ${pr(o.sl)}.` : ''}` : 'A regra já manda sair.'}</li>`).join('')}</ul>` : '<p class="muted">Ainda não tens nenhuma moeda registada.</p>'}</article>
    ${fora.length ? `<article class="cartao espaco"><h3>Não entram hoje</h3><p>${fora.map(o => esc(moeda(o))).join(', ')}. Não sobem o suficiente.</p>
      <details class="grupo"><summary>A que preço entra cada uma</summary><ul>${fora.filter(o => o.forca).map(o => `<li><strong>${esc(moeda(o))}:</strong> já sobe, mas a regra só punha ${eur(o.pedia, 2)} e a MEXC não aceita menos de 1 €.</li>`).join('')}
        ${fora.filter(o => !o.forca).toSorted((a, b) => falta(a) - falta(b)).map(o => `<li><strong>${esc(moeda(o))}:</strong> entra se o dia fechar acima de ${preco(o.entrar)} (falta ${pct(falta(o)).replace('+', '')}).</li>`).join('')}</ul></details></article>` : ''}` : ''}
    ${tokens.length ? `<article class="cartao espaco"><h3>Fundos na MEXC: a regra não dá ordens</h3>
      <p>Testei a regra de entrar e sair nestes fundos, em 20 a 32 anos. <strong>Rendeu menos do que comprar e guardar</strong>, e com o custo destes tokens quase nada. Por isso aqui não há «entra» nem «sai».</p>
      <ul>${tokens.map(o => `<li><strong>${esc(o.nome)}:</strong> a regra deu ${sinal(o.cara)} por ano; guardar deu ${sinal(o.guardar)} por ano.</li>`).join('')}</ul>
      <p class="muted">Guardar rendeu mais, mas com quedas fortes pelo caminho (45 % a 80 % no pior momento). Passado não garante futuro.</p>
      <details class="grupo"><summary>Se quiseres um destes para guardar</summary>
        <ul>${tokens.map(o => `<li><strong>${esc(o.nome)}:</strong> na MEXC é ${esc(o.par)}, em Spot.${o.custo == null ? '' : ` Entrar e sair custa agora ${num(o.custo * 100, 1)} %.`}</li>`).join('')}</ul>
        <p>São tokens: uma empresa (Ondo) diz ter o fundo verdadeiro por trás. Negoceiam em USDT; tu tens USDC, que é preciso trocar primeiro. A bolsa americana está ${bolsaAberta ? 'aberta' : 'fechada'} agora (14h30 às 21h de Lisboa); com ela fechada, comprar costuma custar mais.</p>
        <p class="muted">A decisão de ter ou não um fundo é tua: a app não a toma.</p></details></article>` : ''}
    ${robos.length ? `<article class="cartao tinto espaco"><h3>Testes com dinheiro a fingir</h3><p>Vários robôs experimentam regras diferentes, cada um com 50 € a fingir. Não é dinheiro teu. Servem para ver se as regras ganham antes de arriscares mais.</p>
      <dl class="num">${robos.map(r => { const g = r.banca - r.inicial; return `<dt>${esc(TESTES[r.nome] || r.nome)}</dt><dd class="${cls(g)}">${Math.abs(g) < 0.005 ? 'sem alteração' : (g > 0 ? 'ganha ' : 'perde ') + eur(Math.abs(g), 2)}</dd>`; }).join('')}</dl>
      <p><button class="ligacao" data-ir="trading">Ver os testes ao pormenor</button></p></article>` : ''}
    <details class="grupo espaco"><summary>Ver tudo o resto</summary>
    <div class="topo-hoje">
      <article class="cartao"><div class="r">A tua banca, pelo que registaste</div><div class="grande">${eur(B.atual)}</div>
        <div>${dif >= 0.005 ? 'Ganho' : dif <= -0.005 ? 'Perda' : 'Sem alteração'} ${Math.abs(dif) >= 0.005 ? `de ${eur(Math.abs(dif))} (${pct(dif / B.inicial)})` : ''} desde os ${eur(B.inicial)} iniciais</div>
        ${B.serie.length > 1 ? '<div id="graf-banca"></div>' : '<p class="r">A evolução aparece aqui depois do primeiro registo.</p>'}</article>
      <article class="cartao tinto"><div class="r">Compro hoje?</div><div class="veredicto">${esc(titulo)}</div><p>${esc(texto)}</p>
        ${K && h.sinais.length ? `<p class="muted">Ações e fundos: ${h.sinais.length} ${h.sinais.length === 1 ? 'sinal' : 'sinais'} de curto prazo. Não são para a MEXC. <button class="ligacao" data-ir="trading">Ver trading</button></p>` : ''}
        ${s ? `<p class="muted">Sentimento na cripto: ${esc(s.classe)} (${s.valor} em 100).</p>` : ''}</article>
    </div>
    ${h.primeira_vez ? `<article class="cartao comeco"><h3>Começa por aqui</h3><ol>
      <li>Lê as lições. São curtas. <button class="ligacao" data-ir="aprender">Abrir lições</button></li>
      <li>Experimenta uma compra a fingir, sem gastar nada. <button class="ligacao" data-ir="oportunidades">Simular</button></li>
      <li>Pratica com dinheiro a fingir. <button class="ligacao" data-ir="trading">Abrir o treino</button></li>
      <li>Só depois, se quiseres, compra na tua plataforma e regista aqui. <button class="ligacao" data-ir="registar">Registar</button></li></ol></article>`
      : '<p class="acoes"><button class="primario" data-ir="registar">Registar compra ou venda</button></p>'}
    <p><button class="ligacao" data-ir="plano" data-alvo="#avisos">Avisos no telemóvel</button></p>
    <article class="cartao"><h3>Os teus travões</h3>
      <p>Em cada compra aceitas perder cerca de <strong>${eur(h.perda_aceite)}</strong> se correr mal, ${num(h.risco_pct * 100, 1)} % da tua banca. Numa queda brusca podes perder mais.</p>
      ${medidor('Perdas deste mês', h.perdas_mes, h.limites.perda_max_mensal, eur)}
      ${medidor('Dinheiro investido', B.investido, h.limites.exposicao_max, eur)}
      ${medidor('Compras e vendas em 7 dias', h.operacoes_7d, h.limites.max_operacoes_semana, v => num(v, 0))}</article>
    <h2>Fundos, ações e ouro</h2>
    <p class="muted">Um fundo junta muitas empresas numa só compra: se uma correr mal, pesa pouco. Uma ação sozinha arrisca muito mais. Não se compram na MEXC: precisas de uma corretora. Toca para veres o risco e os custos.</p>
    ${['etf', 'materias', 'acoes'].map(c => { const xs = (K?.ativos || []).filter(a => a.classe === c); return xs.length ? `<details class="grupo"><summary>${CLASSES[c]} (${xs.length})</summary>${xs.map(bolsaHtml).join('')}</details>` : ''; }).join('')}
    <h2>Cripto</h2>
    ${K?.teste?.ativos ? `<p class="muted">No teste do passado, estas regras deram ganho em ${K.teste.ganham} de ${K.teste.ativos} moedas.</p>` : ''}
    <p class="muted">Toca numa moeda para veres porquê, quanto pôr e como teria corrido no passado.${h.atualizado ? ` Análise de ${new Date(h.atualizado).toLocaleString('pt-PT', {dateStyle: 'short', timeStyle: 'short'})}, ${h.precos_de ? 'com os preços dessa hora' : 'preços deste momento'}.` : ''}</p>
    ${ok.map(a => ativoHtml(a, K)).join('')}${esp.slice(0, 4).map(a => ativoHtml(a, K)).join('')}
    ${esp.length > 4 ? `<details class="grupo"><summary>Mais moedas para esperar (${esp.length - 4})</summary>${esp.slice(4).map(a => ativoHtml(a, K)).join('')}</details>` : ''}
    <details class="grupo"><summary>Moedas a evitar (${por('evitar').length})</summary>${por('evitar').map(a => ativoHtml(a, K)).join('')}</details>
    <h2>Notícias que podem mexer com o mercado</h2>${noticiasHtml(h.noticias)}
    <p><button class="secundario" data-ir="mercado">Ver todo o mercado</button></p>
    <p class="aviso-legal"><strong>Antes de depositares dinheiro:</strong> vê se a tua plataforma tem licença europeia e quanto cobra. <button class="ligacao" data-ir="aprender" data-alvo="#dinheiro">Lê o guia de dinheiro e impostos</button></p></details>`;
  if (B.serie.length > 1) grafico($('#graf-banca'), [{nome: 'Banca', classe: 'l1', valores: B.serie.map(p => p.valor)}], B.serie.map(p => dia(p.data)), eur);
  el.querySelectorAll('[data-simular]').forEach(b => b.onclick = () => { parPedido = b.dataset.simular; $('#filtro-classe').value = b.dataset.classe || 'cripto'; montantePedido = b.dataset.montante; mostrar('oportunidades'); });
});
let parPedido = null, montantePedido = '';

let dadosNoticias = null, dadosMercado = null;
function carregarMercado() {
  carregar('#mercado-corpo', async el => {
    const m = dadosMercado = await api('/api/mercado'), c = m.contexto, g = c.global, s = c.sentimento, b = c.btc, W = c.bolsa?.mundo, O = c.bolsa?.ouro;
    el.innerHTML = `<div class="kpis">
      ${W ? `<div class="kpi"><div class="r">Fundo das bolsas do mundo (EUNL)</div><div class="v">${preco(W.preco)}</div><div class="r">${pct(W.var)} no último dia. ${pct(W.por_ano)} por ano em ${num(W.anos, 0)} anos, com uma queda de ${pct(-W.pior_queda, 0).replace('+', '')} pelo caminho.</div></div>` : ''}
      ${O ? `<div class="kpi"><div class="r">Ouro, por grama</div><div class="v">${preco(O.preco)}</div><div class="r">${pct(O.var)} no último dia. ${pct(O.por_ano)} por ano em ${num(O.anos, 0)} anos.</div></div>` : ''}
      ${b ? `<div class="kpi destaque"><div class="r">Bitcoin</div><div class="v">${preco(b.preco)}</div><div class="r">Em ${esc(b.regime)}. ${pct(b.queda_do_maximo)} desde o máximo de um ano.</div></div>` : ''}
      ${g ? `<div class="kpi tinto"><div class="r">Valor de toda a cripto</div><div class="v">${num(g.capitalizacao_eur / 1e9, 0)} mil M€</div><div class="r">${pct(g.var24h)} em 24 h</div></div>
      <div class="kpi"><div class="r">Peso do Bitcoin</div><div class="v">${num(g.dominancia_btc * 100, 1)} %</div><div class="r">Quando sobe, as outras moedas costumam sofrer mais.</div></div>` : ''}</div>
      ${s ? `<article class="cartao espaco"><h3>Medo ou ganância: ${esc(s.classe)} (${s.valor} em 100)</h3><p>${esc(s.leitura)}</p><div id="graf-sent"></div></article>` : ''}
      ${c.falhas.length ? `<p class="aviso">Sem resposta de: ${c.falhas.map(esc).join(', ')}</p>` : ''}
      ${m.listagens.length ? `<details class="grupo"><summary>Novas listagens anunciadas pela Binance (${m.listagens.length})</summary><p class="muted">Moedas acabadas de listar costumam oscilar muito. Novidade não é qualidade.</p>${noticiasHtml(m.listagens)}</details>` : ''}${fontes(c.fontes)}`;
    if (s) { const n = s.serie30.length; grafico($('#graf-sent'), [{nome: 'Índice', classe: 'l1', valores: s.serie30}], s.serie30.map((_, i) => dia(Date.now() - (n - 1 - i) * 864e5)), v => num(v, 0)); }
    desenharMercados();
  });
  carregar('#noticias', async () => { dadosNoticias = await api('/api/noticias'); desenharNoticias(); });
}
function desenharNoticias() {
  if (!dadosNoticias) return;
  const todas = $('#filtro-noticias').value === 'todas', it = dadosNoticias.itens.filter(i => todas || i.importancia === 'alta').slice(0, 40);
  $('#noticias').innerHTML = noticiasHtml(it) + `<p class="fontes">${esc(dadosNoticias.nota)}${dadosNoticias.falhas.length ? ' Sem resposta de: ' + dadosNoticias.falhas.map(esc).join(', ') : ''}</p>`;
}
function desenharMercados() {
  if (!dadosMercado) return;
  const f = $('#filtro-mercados').value;
  if (CLASSES[f]) {
    $('#mercados').innerHTML = `<table><tr><th>Ativo</th><th class="n">Preço</th><th class="n">Último dia</th><th class="n">Por ano, a guardar</th><th class="n">Maior queda</th><th>Risco</th></tr>
      ${dadosMercado.mercados.filter(m => m.classe === f).map(m => `<tr><td>${nome(m.base, m.nome)}</td><td class="n">${preco(m.preco)}</td><td class="n ${cls(m.var24h)}">${pct(m.var24h)}</td><td class="n">${pct(m.guardar?.por_ano)}</td><td class="n">${pct(m.guardar?.pior_queda, 0)}</td><td>${RISCOS[m.risco] || 'Sem dados'}</td></tr>`).join('')}</table>`;
    return rotularTabelas();
  }
  const ms = dadosMercado.mercados.filter(m => m.classe === 'cripto').filter(m => f === 'todos' || (f === 'novos' ? m.novo : m.liquido));
  $('#mercados').innerHTML = ms.length ? `<table><tr><th>Ativo</th><th class="n">Preço</th><th class="n">24 h</th><th class="n">Volume 24 h</th><th class="n">Diferença compra/venda</th><th>Avisos</th></tr>
    ${ms.map(m => `<tr><td>${nome(m.base)}</td><td class="n">${preco(m.preco)}</td><td class="n ${cls(m.var24h)}">${pct(m.var24h)}</td><td class="n">${eur(m.volume_24h_eur, 0)}</td><td class="n">${m.spread == null ? '—' : num(m.spread * 100, 2) + ' %'}</td><td>${m.avisos.map(esc).join(' ') || 'Sem avisos'}</td></tr>`).join('')}</table>`
    : '<p class="muted">Nenhum mercado em euros aberto nos últimos 120 dias.</p>';
  rotularTabelas();
}
$('#filtro-noticias').onchange = desenharNoticias;
$('#filtro-mercados').onchange = desenharMercados;
$('#filtro-classe').onchange = () => { $('#lista-oport').innerHTML = ''; carregarOport(); };

const carregarOport = () => carregar('#lista-oport', async el => {
  const classe = $('#filtro-classe').value;
  const [ops, p] = await Promise.all([classe === 'cripto' ? api('/api/oportunidades') : api('/api/mercado').then(m => m.mercados.filter(x => x.classe === classe && x.simulavel)), api('/api/plano')]);
  const sugerido = Math.min(p.limites.max_por_operacao, 10);
  el.innerHTML = ops.map(o => `
    <article class="cartao oport" data-par="${esc(o.par)}">
      ${o.guardar ? `<div class="topo"><h3>${nome(o.base, o.nome)}</h3><span class="num">${preco(o.preco)}</span><span class="num muted">Último dia <span class="${cls(o.var24h)}">${pct(o.var24h)}</span></span><span class="num muted">${RISCOS[o.risco]}</span></div>
      <p>${guardarTexto(o.guardar)}</p>${o.avisos.length ? lista(o.avisos) : ''}` : `<div class="topo"><h3>${nome(o.cripto)}</h3><span class="num">${preco(o.preco)}</span>
        ${[['24 h', o.var24h], ['7 dias', o.var7], ['30 dias', o.var30]].map(([t, v]) => `<span class="num muted">${t} <span class="${cls(v)}">${pct(v)}</span></span>`).join('')}</div>
      <div class="muted">Tendência: ${esc(o.tendencia)}</div>
      <div class="colunas"><div><strong>Porque merece análise</strong>${lista(o.sinais)}</div><div><strong>Riscos</strong>${lista(o.riscos)}</div></div>
      <details><summary>Dados usados</summary><dl class="num">
        <dt>Média de 20 dias</dt><dd>${preco(o.dados.mm20)}</dd><dt>Média de 50 dias</dt><dd>${preco(o.dados.mm50)}</dd>
        <dt>Mínimo e máximo de 90 dias</dt><dd>${preco(o.dados.min90)} e ${preco(o.dados.max90)}</dd>
        <dt>Oscilação diária típica</dt><dd>${num(o.dados.vol30_diaria * 100, 1)} %</dd><dt>Volume em 24 h</dt><dd>${eur(o.dados.volume_24h_eur, 0)}</dd></dl>${fontes(o.fontes)}</details>`}
      <form class="simular"><label>Montante (€)<input name="montante" inputmode="decimal" value="${num(sugerido, 0, 2)}"></label>
        <label>Preço limite (opcional)<input name="preco" inputmode="decimal" placeholder="Preço atual"></label>
        <button class="secundario">Simular compra</button></form>
      <div class="sim" role="status"></div></article>`).join('');
  el.querySelectorAll('form').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const card = f.closest('.oport'), alvo = card.querySelector('.sim'), bt = f.querySelector('button');
    if (Number.isNaN(lerNum(f.montante.value)) || (f.preco.value.trim() && Number.isNaN(lerNum(f.preco.value)))) return alvo.innerHTML = '<p class="perda">Escreve números sem pontos nos milhares e com vírgula nos decimais. Exemplo: 42406,50</p>';
    const q = new URLSearchParams({par: card.dataset.par, montante: lerNum(f.montante.value), preco: f.preco.value.trim() ? lerNum(f.preco.value) : ''});
    alvo.innerHTML = '<p class="muted">A simular…</p>'; bt.disabled = true;
    try { const s = await api('/api/simular?' + q); alvo.innerHTML = renderSim(s); rotularTabelas(); alvo.querySelector('.usar').onclick = () => anexar(s); }
    catch (err) { alvo.innerHTML = `<p class="perda">${esc(err.message)}</p>`; }
    bt.disabled = false;
  });
  if (parPedido) { const c = el.querySelector(`[data-par="${parPedido}"]`); parPedido = null; if (c && montantePedido) c.querySelector('form').montante.value = num(montantePedido, 0, 2); c?.scrollIntoView({block: 'start'}); c?.querySelector('form').requestSubmit(); }
});

function renderSim(s) {
  const c = s.custos, r = s.risco;
  return `<div class="resultado-sim">
    <p>${s.bolsa ? '<strong>Isto é só um exercício.</strong> Para este tipo de ativo a app não diz se deves comprar: mostra os custos e o risco.' : s.estado === 'cumpre' ? '<strong class="ganho">Esta moeda passa nas regras hoje.</strong> Isso não garante ganho.' : `<strong class="perda">${s.estado === 'evitar' ? 'Evitar' : 'Esperar'}: hoje esta moeda não passa nas regras.</strong> Isto é só um exercício.`}</p>
    ${s.regras_falhadas.length ? `<p>O que falta:</p>${lista(s.regras_falhadas)}` : ''}
    <p>${s.limites.dentro ? 'O montante cabe nos teus limites.' : `<strong class="perda">O montante passa os teus limites.</strong> ${s.limites.falhas.map(esc).join(' ')}`}</p>
    <div class="colunas">
      <div><strong>Operação</strong><dl class="num"><dt>Gastas</dt><dd>${eur(s.exposicao_total_eur)}</dd><dt>Quantidade</dt><dd>${qtd(s.quantidade)} ${esc(s.nome || s.cripto)}</dd>
        <dt>Preço</dt><dd>${preco(s.preco_estimado)}</dd><dt>Comissões (compra e venda)</dt><dd>${eur(c.comissao_compra_eur + c.comissao_venda_estimada_eur)}</dd>
        <dt>Diferença entre comprar e vender</dt><dd>${c.spread_pct == null ? 'Vê na corretora' : num(c.spread_pct * 100, 3) + ' %'}</dd><dt>Só ganhas acima de</dt><dd>${preco(r.preco_equilibrio)}</dd></dl></div>
      <div><strong>Sai se acontecer isto</strong>${lista(s.invalidacao)}</div>
      ${r.alertas.length ? `<div><strong class="aviso">Atenção</strong>${lista(r.alertas)}</div>` : ''}</div>
    <table><tr><th>E se, em 7 dias…</th><th class="n">Preço</th><th class="n">Recebes</th><th class="n">Resultado</th></tr>
      ${Object.values(r.cenarios).map(x => `<tr><td>${esc(x.descricao)}</td><td class="n">${preco(x.preco)}</td><td class="n">${eur(x.valor_liquido)}</td><td class="n ${cls(x.resultado_eur)}">${eur(x.resultado_eur)} (${pct(x.resultado_pct)})</td></tr>`).join('')}</table>
    <details><summary>Como colocar a ordem, passo a passo</summary><ol>${s.guia.map(x => `<li>${esc(x)}</li>`).join('')}</ol></details>${fontes(s.fontes)}
    <button class="secundario usar">Registar com base nesta simulação</button></div>`;
}

// O que os testes de 17/12/2026 deram em cada escala (ver minutos.py).
const ESCALAS = {'1d': 'Um dia', '1h': '1 hora', '15m': '15 minutos', '5m': '5 minutos'};
const PROVA = {
  cripto: {'1h': ['', 'Testada em 8 criptomoedas, durante 3 anos: ganhou em 6, com +7 % em média. Na segunda metade perdeu 4 %. Faz cerca de 650 ordens por ano em cada uma.'],
    '15m': ['Nos testes perdeu: as comissões comem o ganho.', 'Testada em 8 criptomoedas, durante 3 anos: perdeu nas 8, com -43 % em média. Sem custos teria ganho 24 %, mas faz cerca de 2900 ordens por ano em cada uma.'],
    '5m': ['Nos testes foi a pior: perdeu quase sempre.', 'Testada em 4 criptomoedas, durante 1 ano: perdeu nas 4, com -70 % em média. Faz cerca de 12 000 ordens por ano em cada uma.']},
  etf: {'1h': ['Nos testes, quase todos os ETF perderam nesta escala.', 'Testada em 10 fundos, durante 2 a 3 anos: ganhou em 3 (Nasdaq, semicondutores e ouro). Em média deu +1 %; guardar deu +43 %.'],
    '15m': ['Nos testes perdeu: os custos comem o ganho.', 'Testada em 10 fundos, só durante 60 dias, porque a fonte não dá mais: perdeu nos 10, com -5,5 % em média.'],
    '5m': ['Nos testes foi a pior: perdeu sempre.', 'Testada em 10 fundos, só durante 60 dias, porque a fonte não dá mais: perdeu nos 10, com -12 % em média.']}};
const PROVA_DIA = {cripto: 'Testada a 17/12/2026 em 10 criptomoedas, com custos: ganhou nas 10, desde 2018 ou desde que cada uma existe. São moedas que sobreviveram, o que ajuda o resultado. Em Bitcoin e Ethereum, a meias, deu +13,8 % por ano, com uma pior queda de 17 %. Guardar deu +26,8 %, com uma queda de 76 %. Em 2026 está a perder cerca de 2 %.',
  etf: 'Testada a 17/12/2026 em 10 fundos, com custos, até 8 anos e meio: ganhou em 9, com +51 % em média. Guardar deu +154 %, mas com quedas até 39 %; aqui a pior foi de 19 %.'};
// Leitura do gráfico: tendência, preço de entrada e preço de saída. Uma decisão por vela, no fecho.
const mostrarLeitura = () => carregar('#ler-corpo', async el => {
  const par = $('#ler-par').value, esc_ = $('#ler-escala').value, x = await api(`/api/leitura?par=${encodeURIComponent(par)}&escala=${esc_}`); if ($('#ler-par').value !== par || $('#ler-escala').value !== esc_) return;
  const diario = x.escala === '1d', tipo = x.classe === 'cripto' ? 'cripto' : 'etf', [cuidado, prova] = diario ? ['', PROVA_DIA[tipo]] : PROVA[tipo][x.escala];
  const quando = s => diario ? dia(s) : new Date(s).toLocaleString('pt-PT', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
  const n = x.serie.length, nivel = v => x.serie.map(() => v), onde = new Map(x.serie.map((s, i) => [s[0], i]));
  const titulo = !x.forca ? 'Ficar de fora' : x.mudou > 0 && x.forca === x.mudou ? 'Entrar' : x.mudou > 0 ? 'Reforçar' : x.mudou < 0 ? 'Reduzir' : 'Manter';
  const forca = !x.forca ? 'Não há tendência de subida.' : x.forca <= 3 ? 'A subida está a começar ou é fraca.' : x.forca <= 6 ? 'Há uma tendência de subida média.' : 'Há uma tendência de subida forte.';
  el.innerHTML = `<div class="veredicto espaco">${x.mudou < 0 && !x.forca ? 'Sair' : titulo}</div><p>${forca} ${x.forca} de ${x.prazos} prazos estão em subida, no fecho de ${quando(x.dia)} (${preco(x.fecho)}).</p>
    ${cuidado ? `<p class="aviso">${cuidado}</p>` : ''}${diario ? '' : `<p class="muted">No gráfico de um dia: ${x.dia_forca ? `${x.dia_forca} de ${x.prazos} prazos em subida.` : 'sem subida. Entrar aqui é ir contra a tendência maior.'}</p>`}
    <div id="ler-graf"></div>
    ${x.real ? `<div class="resultado-sim"><strong>Com dinheiro real, no máximo ${eur(x.real.maximo, 0)} ao todo</strong>
      <p>${x.real.acao === 'comprar' ? `A regra pede: comprar ${eur(x.real.montante, 2)} e marcar a venda automática (SL) em ${preco(x.real.sl)}.` : x.real.acao ? `A regra pede: vender ${x.real.tudo ? 'tudo' : 'cerca de ' + eur(x.real.montante, 2)}.` : 'Nada a fazer agora.'} Tens ${eur(x.real.tens, 2)} registados em Plano e a regra pede ${eur(x.real.alvo, 2)}.</p>
      <p class="muted">A ordem é sempre posta por ti na MEXC: a app não a envia. ${x.real.acao === 'comprar' ? `Vê os passos em Analisar, com ${eur(x.real.montante, 2)}, e regista a compra em Plano. ` : x.real.acao ? 'Depois regista a venda em Plano. ' : ''}Diferenças abaixo de 1 € não contam: a MEXC não aceita ordens mais pequenas.</p></div>` : ''}
    <dl class="num">${x.entrar ? `<dt>${x.forca ? 'Reforça' : 'Entra'} se fechar acima de</dt><dd>${preco(x.entrar)} (${pct(x.entrar / x.fecho - 1)})</dd>` : ''}${x.sair ? `<dt>Começa a sair se fechar abaixo de</dt><dd>${preco(x.sair)} (${pct(x.sair / x.fecho - 1)})</dd><dt>Sai de tudo abaixo de</dt><dd>${preco(x.sair_tudo)} (${pct(x.sair_tudo / x.fecho - 1)})</dd>` : ''}
      <dt>Parte do dinheiro que a regra põe</dt><dd>${pct(x.peso, 0).replace('+', '')}</dd></dl>
    ${x.sinais.length ? `<details><summary>Últimas entradas e saídas</summary><dl class="num">${x.sinais.toReversed().map(s => `<dt>${quando(s.dia)}</dt><dd>${s.para ? 'Entrou' : 'Saiu'}${onde.has(s.dia) ? ' a ' + preco(x.serie[onde.get(s.dia)][1]) : ''}</dd>`).join('')}</dl></details>` : ''}
    <details><summary>Como lê o gráfico e o que provou</summary><p>Olha para 9 prazos, de 5 a 360 ${diario ? 'dias' : 'velas'}. Cada prazo entra quando o preço fecha acima do máximo ${diario ? 'desses dias' : 'dessas velas'}. Sai quando fecha abaixo do meio entre o máximo e o mínimo. Esse preço de saída só sobe, nunca desce.</p>
      <p>${prova}</p>
      ${diario ? '' : `<p>As velas chegam com 5 a 10 minutos de atraso.${tipo === 'etf' ? ' Na bolsa, a fonte atrasa mais 15 a 20.' : ''}</p>`}
      <p>Falha quando o preço anda aos altos e baixos: entra e sai várias vezes com pequenas perdas. É uma regra, não um conselho para ti.</p></details>`;
  if (n > 1) grafico($('#ler-graf'), [{nome: 'Preço', classe: 'l1', valores: x.serie.map(s => s[1])}, ...(x.entrar ? [{nome: x.forca ? 'Reforça' : 'Entra', classe: 'entra', valores: nivel(x.entrar)}] : []), ...(x.sair ? [{nome: 'Começa a sair', classe: 'sai', valores: nivel(x.sair)}] : [])],
    x.serie.map(s => quando(s[0])), preco, x.sinais.filter(s => onde.has(s.dia)).map(s => ({i: onde.get(s.dia), v: x.serie[onde.get(s.dia)][1], classe: s.para ? 'entrou' : 'saiu'})));
});

// Trading: sinais de curto prazo e conta de treino, com dinheiro a fingir.
const carregarTrading = () => carregar('#trading-corpo', async el => {
  const d = await api('/api/trading'), Q = d.nasdaq, C = d.robos.find(r => r.nome === 'Cripto'), dias = d.ronda ? Math.floor((Date.now() - Date.parse(d.ronda.desde)) / 864e5) : 0,
    passou = C && dias >= 90 && C.desempenho.vendas >= 30 && C.banca > C.inicial, R = d.limites_robo, X = d.testes.cripto, T = d.treino, dif = T.banca - T.inicial, D = T.desempenho;
  const teste = c => d.testes[c] && `<tr><td>${CLASSES[c]}</td><td class="n ${cls(d.testes[c].media)}">${pct(d.testes[c].media)}</td><td class="n">${pct(d.testes[c].acerto, 0).replace('+', '')}</td><td class="n">${d.testes[c].ganham} de ${d.testes[c].ativos}</td><td class="n">${d.testes[c].batem_guardar} de ${d.testes[c].ativos}</td><td>${d.testes[c].aprovada ? 'Dá sinais' : 'Reprovada: sem sinais'}</td></tr>`;
  const A = d.testes.acoes;
  el.innerHTML = `
    <div class="topo-hoje">
      <article class="cartao escuro"><div class="r">Conta de treino, dinheiro a fingir</div><div class="grande">${eur(T.banca)}</div>
        <div>${dif >= 0.005 ? `Ganho de ${eur(dif)}` : dif <= -0.005 ? `Perda de ${eur(-dif)}` : 'Sem alteração'} desde os ${eur(T.inicial)} iniciais. ${D.vendas ? `${num(D.taxa_acerto * 100, 0)} % de ${D.vendas} vendas com ganho.` : 'Ainda sem vendas.'}</div></article>
      <article class="cartao tinto"><div class="r">Há sinais hoje?</div><div class="veredicto">${d.lista.length ? `${d.lista.length} ${d.lista.length === 1 ? 'sinal' : 'sinais'}` : 'Sem sinais'}</div>
        <p>${d.lista.length ? 'Um sinal é um preço que acabou de passar o máximo de 20 dias. Não é uma certeza.' : 'Nada passou o máximo de 20 dias em subida. Esperar faz parte do trading.'}</p></article></div>
    ${d.lista.map(s => `<article class="cartao espaco"><div class="topo"><h3>${nome(s.base, s.nome)}</h3><span class="num">${preco(s.preco)}</span><span class="muted">${CLASSES[s.classe]}</span></div>
      <dl class="num"><dt>Entrada</dt><dd>passou ${preco(s.maximo20)}</dd><dt>Sai se descer até</dt><dd>${preco(s.stop)}</dd><dt>Ou se fechar abaixo do mínimo de 10 dias</dt><dd>${preco(s.minimo10)}</dd>
        <dt>Quanto pôr, no máximo</dt><dd>${s.montante ? eur(s.montante) : '0 €'}</dd><dt>Ganho médio no passado</dt><dd>${eur(s.media_eur)} em ${eur(s.valor)}</dd><dt>Comissões, ida e volta</dt><dd>${eur(s.custo_ida_volta)}</dd></dl>
      ${s.compensa ? '' : '<p class="aviso">Não compensa com a tua comissão: ela come o ganho médio. Só para treino.</p>'}
      <button class="primario" data-treinar="${esc(s.par)}">Comprar a fingir</button> <button class="secundario" data-simular="${esc(s.par)}" data-classe="${s.classe}">Analisar e simular</button></article>`).join('')}
    ${d.leituras.length ? `<h2>Leitura do gráfico</h2>
    <article class="cartao"><label>Gráfico <select id="ler-par">${d.leituras.map(x => `<option value="${esc(x.par)}">${esc(x.nome || NOMES[x.base] || x.base)}</option>`).join('')}</select></label>
      <label class="espaco">Cada vela vale <select id="ler-escala">${Object.entries(ESCALAS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label><div id="ler-corpo" aria-live="polite"></div></article>` : ''}
    <article class="cartao espaco"><h3>Os teus 50 €, por etapas</h3>
      <ol><li><strong>A fingir (${passou ? 'feita' : 'estás aqui'}).</strong> Dinheiro real: 0 €. O robô da cripto tem de chegar a 90 dias, 30 vendas e resultado positivo. ${C ? `Vai em ${dias} dias, ${C.desempenho.vendas} vendas e ${eur(C.banca - C.inicial)}.` : 'Ainda não começou.'} Entretanto, pratica tu na conta de treino.</li>
        <li><strong>Pouco dinheiro.</strong> No máximo 10 € reais ao todo, com a venda automática marcada na própria ordem. Também até 30 vendas.</li>
        <li><strong>Mais um pouco.</strong> Até 30 €, só se a etapa 2 acabar com ganho.</li></ol>
      <p>A 18/12/2026 decidiste começar já a etapa 2, antes de a etapa 1 acabar: 10 € reais no máximo, na leitura diária de 8 moedas. As ordens estão no separador Hoje.</p>
      <p><strong>Quando parar:</strong> se perderes 5 € reais no total, paras e voltas à etapa 1. Nenhuma regra evita todas as perdas, mas esta impede que uma perda pequena passe a grande.</p></article>
    ${Object.keys(d.dia).length ? `<h2>O melhor do dia para trading</h2>
    <p>É o ativo que mais se mexe para o custo que tem. Diz <strong>onde</strong> há movimento, não diz se vai subir ou descer.</p>
    <div class="grelha3">${Object.entries(d.dia).map(([k, x]) => { const a = x.lista[0]; return `<article class="cartao"><h3>${CLASSES[k]}: ${nome(a.base, a.nome)}</h3>
      <dl class="num"><dt>Mexe-se num dia típico</dt><dd>${pct(a.movimento).replace('+', '')}</dd><dt>Custo de comprar e vender</dt><dd>${pct(a.custo, 2).replace('+', '')}</dd><dt>Montante para arriscar até 1 % (${eur(a.risco)})</dt><dd>${eur(a.montante)}</dd></dl>
      <p><strong>Comprovado:</strong> em ${num(x.dias, 0)} dias, o escolhido mexeu-se mais do que a maioria em ${num(x.mexeu_mais * 100, 0)} de cada 100.</p>
      <p><strong>Não comprovado:</strong> a direção. Comprá-lo todos os dias e vender no dia seguinte deu ${pct(x.rendeu, 2)} por dia, em média, já com custos. Ganhou em ${num(x.ganhou * 100, 0)} de cada 100 dias.</p>
      <p class="muted">A seguir: ${x.lista.slice(1).map(y => `${esc(y.base)} (${pct(y.movimento).replace('+', '')})`).join(', ')}. ${k === 'cripto' ? `Na MEXC: ${esc(a.mexc || '')}.` : 'Não se compra na MEXC.'}</p>
      <button class="primario" data-treinar="${esc(a.par)}" data-montante="${a.montante.toFixed(2)}">Comprar a fingir</button> <button class="secundario" data-simular="${esc(a.par)}" data-classe="${esc(a.classe)}">Analisar e simular</button></article>`; }).join('')}</div>` : ''}
    ${Q?.dia ? `<h2>Um só gráfico: Nasdaq</h2>
    <article class="cartao"><h3>${Q.dentro ? 'A regra diz: estar dentro' : 'A regra diz: estar fora'}</h3>
      <p>${esc(Q.nome)}, ${preco(Q.preco)}. No último fecho de mês (${dia(Q.dia)}) estava ${Q.dentro ? 'acima' : 'abaixo'} da média de 200 dias: ${preco(Q.fecho)} contra ${preco(Q.media200)}. A média está agora em ${preco(Q.media200_agora)}.</p>
      <ul><li><strong>Quando olhar:</strong> uma vez por mês, depois do último dia de bolsa. Nos outros dias não se faz nada.</li>
        <li><strong>Comprar ou manter</strong> se o mês fechou acima da média de 200 dias.</li><li><strong>Vender ou ficar de fora</strong> se fechou abaixo.</li></ul>
      <dl class="num"><dt>Regra, por ano (${num(Q.anos, 1)} anos)</dt><dd>${pct(Q.por_ano)}</dd><dt>Guardar sempre, por ano</dt><dd>${pct(Q.guardar_por_ano)}</dd><dt>Pior queda com a regra</dt><dd>${pct(Q.pior, 0)}</dd><dt>Pior queda a guardar</dt><dd>${pct(Q.guardar_pior, 0)}</dd></dl>
      <details><summary>O que também testei e porque ficou de fora</summary>
        <p>A 17/12/2026, no índice desde 1985, esta regra deu 11,6 % por ano com uma pior queda de 40 %. Guardar sempre deu 13,8 %, com uma pior queda de 83 %.</p>
        <ul><li><strong>Comprar depois de uma queda</strong> (<a href="https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/rsi-2" target="_blank" rel="noopener">RSI de 2 dias, de Larry Connors</a>): acertou 65 em 100, mas deu só 2,9 % por ano. Com custos de 0,3 % por ordem, perdeu.</li>
          <li><strong>Esperar pelo sinal de viragem em 5 minutos:</strong> perdeu nos últimos 60 dias de bolsa, mesmo sem comissões.</li>
          <li><strong>O mesmo em 1 hora:</strong> média positiva, mas com poucas operações (41 a 72 em quase 3 anos). Pode ter sido sorte.</li>
          <li><strong>Rutura da primeira hora nos EUA</strong> (parecida com a do <a href="https://papers.ssrn.com/abstract=4416622" target="_blank" rel="noopener">estudo de Zarattini e Aziz</a>): em 682 dias ganhou sem custos. Com 0,05 % por ordem, perdeu.</li></ul></details>
      <p class="muted">Não se compra na MEXC: é um fundo cotado na bolsa (ISIN ${esc(Q.isin)}) e pede uma corretora que venda frações. O passado não garante o futuro.</p></article>` : ''}
    <h2>O robô</h2>
    <p>Um robô segue a estratégia sozinho, dia e noite, com dinheiro a fingir e preços reais: os da MEXC na cripto. Não mexe no teu dinheiro nem tem ligação a nenhuma plataforma.</p>
    ${d.ronda ? `<p class="muted">A trabalhar desde ${dia(d.ronda.desde)}. Última verificação: ${new Date(d.ronda.visto).toLocaleString('pt-PT', {dateStyle: 'short', timeStyle: 'short'})}.${Date.now() - Date.parse(d.ronda.visto) > 2 * 36e5 ? ' <span class="aviso">Está parado há mais de 2 horas.</span>' : ''}</p>` : '<p class="muted">A primeira ronda ainda não correu.</p>'}
    <div class="grelha3">${d.robos.map(r => { const g = r.banca - r.inicial; return `<article class="cartao"><h3>${esc(r.nome)}</h3>
      <div class="veredicto num">${eur(r.banca)}</div><p class="${cls(g)}">${g >= 0.005 ? `Ganho de ${eur(g)}` : g <= -0.005 ? `Perda de ${eur(-g)}` : 'Sem alteração'}${r.desempenho.vendas ? ` e ${r.desempenho.vendas} vendas feitas` : ', ainda sem vendas'}</p>
      ${r.nome === 'Leitura do gráfico' ? '<p class="muted">Segue o gráfico de um dia em Bitcoin, Ethereum, ETF do Nasdaq e ETF do mundo, um quarto da banca para cada. Põe mais quando há mais prazos em subida e menos quando o preço oscila muito.</p>' : ''}
      ${r.nome === 'Nasdaq' ? '<p class="muted">Põe o dinheiro todo de uma vez, como no teste: arrisca muito mais do que os outros.</p>' : ''}
      ${r.experiencia ? '<p class="muted">É uma experiência: na cripto a estratégia reprovou no teste do passado.</p>' : ''}
      ${r.minutos ? `<p class="muted">Experiência: segue a leitura em velas de 15 minutos, em Bitcoin, Ethereum, ETF do Nasdaq e ETF do mundo, um quarto da banca para cada. Nos testes perdeu por causa dos custos: aqui vês se ao vivo é igual.</p>
      <p>${r.dentro.length ? 'Tem agora ' + r.dentro.map(x => `${eur(x.valor)} em ${NOMES[x.base] || ({SXRV: 'ETF do Nasdaq', VWCE: 'ETF do mundo'})[x.base] || esc(x.base)}`).join(', ') + '.' : 'Não tem nada comprado.'}</p>
      <dl class="num"><dt>Ordens feitas</dt><dd>${num(r.ordens, 0)}</dd><dt>Pago em custos</dt><dd>${eur(r.custos, 2)}</dd><dt>Resultado sem os custos</dt><dd>${eur(g + r.custos, 2)}</dd></dl>
      <p class="muted">Desde ${dia(new Date(r.desde).toISOString())}. Dados até ${new Date(r.visto).toLocaleString('pt-PT', {dateStyle: 'short', timeStyle: 'short'})}.${r.desempenho.vendas ? ` Ganhou ${r.desempenho.ganhas} de ${r.desempenho.vendas}.` : ''} Não manda avisos, porque faz muitas ordens.</p>` : r.tct ? `<p class="muted">Experiência: a minha leitura da TCT, em gráficos de 5 minutos. Aposta na subida ou na descida e fecha tudo no fim do dia. Arrisca 0,5 % de cada vez. Com 50 € reais não se conseguia fazer isto em futuros: numa só operação, o contrato mais pequeno arrisca em geral mais do que os 50 € todos.</p>
      <p>${r.aberta ? `Aposta na ${r.aberta.lado > 0 ? 'subida' : 'descida'} desde ${num(r.aberta.entrada, 0)} pontos. Agora está em ${num(r.aberta.preco, 0)}. Sai com perda em ${num(r.aberta.saida, 0)} ou com ganho em ${num(r.aberta.alvo, 0)}.` : 'Não tem nada aberto. Está à espera dos três toques.'}</p>
      <p class="muted">Desde ${dia(new Date(r.desde).toISOString())}. Dados até ${new Date(r.visto).toLocaleString('pt-PT', {dateStyle: 'short', timeStyle: 'short'})}.${r.desempenho.vendas ? ` Ganhou ${r.desempenho.ganhas} de ${r.desempenho.vendas}.` : ''}</p>` : r.posicoes.length ? `<dl class="num">${r.posicoes.map(x => `<dt>${nome(x.base, x.nome)}</dt><dd class="${cls(x.resultado_eur)}">${eur(x.valor_liquido ?? x.custo)} (${eur(x.resultado_eur)})</dd>`).join('')}</dl>` : `<p>Não tem nada comprado. ${r.nome === 'Nasdaq' && Q?.dentro ? 'Compra quando a bolsa abrir.' : 'Está à espera de um sinal.'}</p>`}
      ${r.fechadas.length ? `<details><summary>Últimas vendas</summary><dl class="num">${r.fechadas.map(v => `<dt>${nome(v.base, v.nome)}, ${dia(v.data)}</dt><dd class="${cls(v.resultado)}">${eur(v.resultado)}</dd>`).join('')}</dl></details>` : ''}</article>`; }).join('')}</div>
    <details class="cartao espaco"><summary><strong>Que regras segue nas ações e na cripto, porque funciona e porque falha</strong></summary>
      <h3 class="espaco">Regras</h3>
      <ul><li><strong>Compra</strong> quando o dia fecha acima do preço mais alto dos 20 dias anteriores e também acima do preço médio de 200 dias.</li>
        <li><strong>Vende</strong> quando o dia fecha abaixo do preço mais baixo dos 10 dias anteriores, ou logo que o preço desce até ao preço de saída, calculado com as piores semanas desse ativo.</li>
        <li><strong>Quanto põe:</strong> escolhe o valor sozinho, pelo risco e pelo histórico. Quanto mais o ativo costuma cair, menos põe. No máximo ${eur(R.max_por_operacao)} por compra e ${eur(R.exposicao_max)} ao todo, de forma a não perder mais de cerca de ${eur(R.perda_max_por_operacao)} em cada uma (${num(100 * R.perda_max_por_operacao / R.capital_inicial, 1)} % da banca).</li>
        <li><strong>Pára</strong> de comprar se perder ${eur(R.perda_max_mensal)} num mês ou se fizer ${num(R.max_operacoes_semana, 0)} operações em 7 dias.</li>
        <li>Verifica os preços de 5 em 5 minutos, dia e noite. Só compra moedas com bastante negociação e mais de 200 dias. Não compra memecoins.</li></ul>
      <h3>Em que se baseia</h3>
      <p>Chama-se seguir a tendência. A versão de 20 e 10 dias é das regras mais antigas e conhecidas do trading. Um <a href="https://papers.ssrn.com/abstract=2089463" target="_blank" rel="noopener">estudo de 2012 com 58 mercados</a> encontrou tendências que duram até um ano, e um <a href="https://abarbon.com/papers/catching-crypto-trends" target="_blank" rel="noopener">estudo de 2025</a> testou uma versão mais elaborada na cripto. Os valores 20, 10 e 200 não foram afinados para dar um bom resultado aqui.</p>
      <h3>Porque pode funcionar</h3>
      <p>Perde pouco muitas vezes e ganha muito poucas vezes. Corta as perdas cedo e fica enquanto o preço sobe. ${X?.acerto ? `No teste da cripto só ${num(X.acerto * 100, 0)} em cada 100 operações ganharam, mas a média foi de ${pct(X.media)}.` : ''}</p>
      <h3>Porque falha</h3>
      <ul><li>Quando o mercado anda aos altos e baixos sem direção, compra no topo e vende no fundo, várias vezes seguidas.</li>
        ${X?.metades ? `<li>Na cripto, a média foi de ${pct(X.metades[0])} por operação na primeira metade do teste e de ${pct(X.metades[1])} na segunda.${X.metades[1] < 0 ? ' Ou seja, deixou de ganhar.' : ''}</li>` : ''}
        ${X?.sem_3_melhores != null ? `<li>Sem as 3 melhores operações em ${X.operacoes}, a média da cripto passa de ${pct(X.media)} para ${pct(X.sem_3_melhores)}. Se falhares essas, o resultado é outro.</li>` : ''}
        <li>Uma notícia má pode fazer o preço saltar abaixo do preço de saída, e a perda é maior do que a prevista.</li>
        <li>Muita gente usa regras parecidas, e o que resultou antes pode deixar de resultar.</li></ul></details>
    <details class="cartao espaco"><summary><strong>Estratégias que testei e não entraram</strong></summary>
      <h3 class="espaco">TCT (The Composite Trader)</h3>
      <p>Três toques num intervalo de preços, compra quando o preço quebra para cima, saída atrás do terceiro toque e alvo no topo do intervalo. Programei a minha leitura do que é público: o curso é pago e ele decide parte a olho.</p>
      <p>Testei só compras, em 8 criptomoedas e 3 anos, com 0,12 % de custo por compra e venda. Por cada 1 € arriscado, perdeu entre 0,03 € e 0,31 € nos gráficos de 15 minutos e entre 0,09 € e 0,81 € nos de 1 hora. Nos de 4 horas ganhou um pouco, mas com 14 a 40 operações, o que pode ser sorte. No Nasdaq foi quase sempre positiva, mas com 28 operações ou menos, e num dos testes perdeu: não chega para concluir. Por isso há lá um robô a fingir, a juntar provas.</p>
      <h3>Moedas novas</h3>
      <p>Comprar no fim do primeiro dia as 314 moedas lançadas na Binance em 3 anos: ao fim de 30 dias, a média foi de -10,9 %, e ao fim de 90 dias, de -25,6 %. Só 26 em cada 100 estavam a ganhar aos 90 dias.</p>
      <h3>Dicas de influenciadores no X</h3>
      <p>Um <a href="https://www.library.hbs.edu/working-knowledge/when-celebrity-crypto-influencers-rake-in-cash-investors-lose-big" target="_blank" rel="noopener">estudo de 36 000 publicações</a> encontrou +1,8 % no primeiro dia e -6,5 % ao fim de 30 dias.</p>
      <p class="muted">Testes feitos a 17/12/2026. Não são recalculados.</p></details>
    <p class="muted">Só vale a pena pensar em dinheiro real se, depois de pelo menos 3 meses e 30 vendas, o resultado for positivo. Mesmo assim não garante nada.</p>
    <h2>O teu treino</h2>
    ${T.erro_precos ? `<p class="aviso">${esc(T.erro_precos)}</p>` : ''}
    ${T.posicoes.length ? `<table><tr><th>Ativo</th><th class="n">Custo</th><th class="n">Vale agora</th><th class="n">Resultado</th><th class="n">Sai se descer até</th><th></th></tr>
      ${T.posicoes.map(x => `<tr><td><span>${nome(x.base, x.nome)}${x.sair ? `<span class="aviso bloco">${esc(x.sair)}</span>` : ''}</span></td><td class="n">${eur(x.custo)}</td><td class="n">${eur(x.valor_liquido)}</td><td class="n ${cls(x.resultado_eur)}">${eur(x.resultado_eur)}</td><td class="n">${x.stop ? preco(x.stop) : '—'}</td><td><button class="ligacao" data-vender="${esc(x.par)}">Vender a fingir</button></td></tr>`).join('')}</table>` : '<p class="muted">Ainda não compraste nada no treino.</p>'}
    <article class="cartao espaco"><h3>Comprar a fingir</h3>
      <form class="simular" id="form-treino"><label>Ativo <select name="par">${Object.entries(CLASSES).map(([c, t]) => `<optgroup label="${t}">${d.ativos.filter(a => a.classe === c).map(a => `<option value="${esc(a.par)}">${esc(a.nome || NOMES[a.base] || a.base)}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label>Montante (€)<input name="montante" inputmode="decimal" value="${num(Math.min(d.limites.max_por_operacao, Math.max(0, T.disponivel)), 0, 2)}"></label><button class="primario">Comprar a fingir</button></form>
      <p id="msg-treino" role="status"></p>
      <p class="muted">Usa preços reais (os da bolsa têm atraso) e a tua comissão: ${num(d.limites.comissao_pct, 0, 3)} % na cripto, ${eur(d.limites.comissao_bolsa_eur)} por ordem na bolsa. Tens ${eur(T.disponivel)} por investir.</p></article>
    ${T.fechadas.length ? `<details class="grupo"><summary>Últimas vendas do treino</summary><table><tr><th>Ativo</th><th>Data</th><th class="n">Resultado</th></tr>${T.fechadas.map(v => `<tr><td>${nome(v.base)}</td><td>${dia(v.data)}</td><td class="n ${cls(v.resultado)}">${eur(v.resultado)}</td></tr>`).join('')}</table></details>` : ''}
    ${D.vendas || T.posicoes.length ? '<p><button class="ligacao" id="recomecar">Recomeçar o treino do zero</button></p>' : ''}
    <h2>Quanto rende, sem ilusões</h2>
    <p>Testei a estratégia no passado, já com 0,2 % de custo por ordem. ${A ? `Nas ações, cada operação rendeu em média ${pct(A.media)}: cerca de ${eur(20 * A.media)} em cada 20 €. ${num((1 - A.acerto) * 100, 0)} em cada 100 operações perderam dinheiro. Com 0,5 % de custo, a média desce para ${pct(A.media_cara)}.` : ''}</p>
    <table><tr><th>Tipo</th><th class="n">Média por operação</th><th class="n">Operações com ganho</th><th class="n">Ativos que ganharam</th><th class="n">Melhor do que guardar</th><th>Resultado</th></tr>${['acoes', 'etf', 'materias', 'cripto'].map(c => teste(c) || '').join('')}</table>
    <p class="muted">Nas ações e nos fundos, comprar e guardar rendeu quase sempre mais do que fazer trading. Um tipo só dá sinais se a estratégia tiver ganho nas duas metades do período, na maioria dos ativos. A cripto tem uma média boa, mas falhou numa das metades. As ações da lista são empresas que hoje são grandes, o que melhora os números do passado. Testei três estratégias: as outras duas reprovaram e não estão na app. A que ficou pode ter passado por sorte.</p>`;
  const msg = t => $('#msg-treino').innerHTML = t;
  const agir = async (corpo, bt) => {
    if (bt) bt.disabled = true;
    try { await api('/api/treino', corpo); await carregarTrading(); msg('<span class="ganho">Feito, a fingir.</span>'); }
    catch (e) { msg(`<span class="perda">${esc(e.message)}</span>`); if (bt) bt.disabled = false; $('#msg-treino').scrollIntoView({block: 'center'}); }
  };
  $('#form-treino').onsubmit = e => { e.preventDefault(); agir({acao: 'comprar', par: e.target.par.value, montante: lerNum(e.target.montante.value)}, e.target.querySelector('button')); };
  if ($('#ler-par')) { $('#ler-par').onchange = $('#ler-escala').onchange = mostrarLeitura; mostrarLeitura(); }
  el.querySelectorAll('[data-treinar]').forEach(b => b.onclick = () => { const f = $('#form-treino'); f.par.value = b.dataset.treinar; if (b.dataset.montante) f.montante.value = b.dataset.montante.replace('.', ','); f.scrollIntoView({block: 'center'}); });
  el.querySelectorAll('[data-vender]').forEach(b => b.onclick = () => agir({acao: 'vender', par: b.dataset.vender}, b));
  el.querySelectorAll('[data-simular]').forEach(b => b.onclick = () => { parPedido = b.dataset.simular; montantePedido = ''; $('#filtro-classe').value = b.dataset.classe; mostrar('oportunidades'); });
  if ($('#recomecar')) $('#recomecar').onclick = () => confirm('Apagar todo o treino e voltar ao início? O teu plano real não muda.') && agir({acao: 'recomecar'});
});

function desenharAvisos(c) {
  $('#avisos').innerHTML = `<h3>Avisos no telemóvel</h3>
    <p>${c.ativo ? 'Ligados. Funcionam com a app fechada, mas podem atrasar cerca de 30 minutos ou falhar: põe também a ordem de saída na tua plataforma.' : 'Recebe um aviso quando um ativo teu chegar ao preço de saída, der sinal de saída ou tiver uma notícia grave, quando aparecer um sinal novo e quando o robô comprar ou vender a fingir.'}</p>
    ${c.ativo && c.do_bigodds ? '<p class="muted">Chegam pelo mesmo canal do Bigodds: não precisas de configurar nada.</p>' : ''}
    ${c.ativo && !c.do_bigodds ? `<ol><li>Instala a app <strong>ntfy</strong> (Play Store ou App Store).</li><li>Na app, toca em <strong>+</strong> e escreve este canal: <strong class="canal">${esc(c.canal)}</strong></li></ol>` : ''}
    ${c.ativo ? '<p class="muted">O nome do canal é secreto: quem o souber vê os avisos, que referem os teus ativos e preços de saída, mas nunca quanto tens. Passam pelo serviço ntfy.sh.</p>' : ''}
    ${c.por_confirmar ? '<p>A mensagem de teste chega dentro de 5 a 30 minutos. Se não chegar, os avisos não estão a funcionar.</p>' : ''}
    <button class="${c.ativo ? 'secundario' : 'primario'}">${c.ativo ? 'Desligar avisos' : 'Ligar avisos'}</button>`;
  $('#avisos button').onclick = async e => {
    e.target.disabled = true;
    try { desenharAvisos(await api('/api/avisos', {ativo: !c.ativo})); } catch (err) { e.target.disabled = false; alert(err.message); }
  };
}

const carregarPlano = () => carregar('#kpis', async () => {
  carregar('#avisos', async () => desenharAvisos(await api('/api/avisos')));
  const p = await api('/api/plano'), L = p.limites, C = p.capital, R = p.resultados, D = p.desempenho;
  $('#kpis').innerHTML = `
    <div class="kpi destaque"><div class="r">Dinheiro por investir</div><div class="v">${eur(C.disponivel)}</div><div class="r">de ${eur(C.inicial)} iniciais. Guarda sempre pelo menos ${eur(C.reserva_minima)}</div></div>
    <div class="kpi tinto"><div class="r">Dinheiro investido</div><div class="v">${eur(C.investido)}</div><div class="r">limite ${eur(L.exposicao_max)}</div></div>
    <div class="kpi"><div class="r">Ganho ou perda já fechado</div><div class="v ${cls(R.realizado)}">${eur(R.realizado)}</div><div class="r">vendas já feitas</div></div>
    <div class="kpi"><div class="r">Ganho ou perda em aberto</div><div class="v ${cls(R.nao_realizado)}">${eur(R.nao_realizado)}</div><div class="r">se vendesses agora</div></div>`;
  $('#limites').innerHTML = `<h3>Os teus limites</h3>
    <dl class="num"><dt>Máximo por compra</dt><dd>${eur(L.max_por_operacao)}</dd><dt>Máximo investido ao todo</dt><dd>${eur(L.exposicao_max)}</dd>
    <dt>Perda máxima por compra</dt><dd>${eur(L.perda_max_por_operacao)} (${num(100 * L.perda_max_por_operacao / L.capital_inicial, 1)} %)</dd>
    <dt>Perda máxima por mês</dt><dd>${eur(L.perda_max_mensal)}</dd><dt>Operações em 7 dias</dt><dd>${p.operacoes_7d} de ${num(L.max_operacoes_semana, 0)}</dd>
    <dt>Comissão da cripto</dt><dd>${num(L.comissao_pct, 0, 3)} %</dd><dt>Comissão da bolsa, por ordem</dt><dd>${eur(L.comissao_bolsa_eur)}</dd></dl>
    ${Object.keys(p.sugeridos).some(k => p.sugeridos[k] !== L[k]) ? `<p class="aviso">Estes limites não são os preparados para 50 € na MEXC: ${eur(p.sugeridos.max_por_operacao)} por compra, ${eur(p.sugeridos.exposicao_max)} ao todo, perda de ${eur(p.sugeridos.perda_max_por_operacao)} por compra.</p><button class="secundario" id="usar-sugeridos">Usar os de 50 € na MEXC</button>` : ''}
    <details><summary>Alterar limites</summary><form id="form-limites" class="formulario" novalidate>
      ${Object.entries({capital_inicial: 'Capital inicial (€, até 100)', max_por_operacao: 'Máximo por compra (€)', exposicao_max: 'Máximo investido ao todo (€)', perda_max_por_operacao: 'Perda máxima por compra (€)',
        perda_max_mensal: 'Perda máxima por mês (€)', max_operacoes_semana: 'Operações em 7 dias', comissao_pct: 'Comissão da cripto (%)', comissao_bolsa_eur: 'Comissão da bolsa, por ordem (€)'}).map(([k, t]) => `<label>${t}<input name="${k}" inputmode="decimal" value="${num(L[k], 0, 3)}"></label>`).join('')}
      <div class="largo"><button class="primario">Guardar limites</button></div><p class="largo" id="msg-limites" role="status"></p></form></details>`;
  if ($('#usar-sugeridos')) $('#usar-sugeridos').onclick = async e => { e.target.disabled = true; try { await api('/api/limites', p.sugeridos); carregarPlano(); } catch (x) { e.target.disabled = false; $('#msg-limites').textContent = x.message; } };
  $('#form-limites').onsubmit = async e => {
    e.preventDefault();
    try { await api('/api/limites', Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, lerNum(v)]))); carregarPlano(); }
    catch (err) { $('#msg-limites').innerHTML = `<span class="perda">${esc(err.message)}</span>`; }
  };
  $('#desempenho').innerHTML = `<h3>Como estou a decidir</h3>${D.vendas ? `<dl class="num"><dt>Vendas com ganho</dt><dd>${num(D.taxa_acerto * 100, 0)} % de ${D.vendas}</dd>
    <dt>Ganho médio</dt><dd>${eur(D.ganho_medio)}</dd><dt>Perda média</dt><dd>${eur(D.perda_media)}</dd><dt>Média por venda</dt><dd class="${cls(D.expectativa)}">${eur(D.expectativa)}</dd>
    <dt>Comissões pagas</dt><dd>${eur(D.comissoes_pagas)}</dd><dt>Vendas muito abaixo do preço de saída</dt><dd>${D.vendas_abaixo_do_stop}</dd></dl><p class="muted">${D.vendas < 30 ? 'Com menos de 30 vendas, estes números ainda dizem mais da sorte do que do método.' : ''}</p>`
    : `<p class="muted">Aparece depois da primeira venda. Vezes em que decidiste não operar: ${D.nao_operar}.</p>`}`;
  $('#modos').innerHTML = `<h3>Modo de funcionamento</h3>` + Object.entries(p.modos).map(([id, m]) => `<div class="modo"><strong>${esc(m.nome)}</strong> <span class="estado ${id === p.modo.id ? 'cumpre' : ''}">${id === p.modo.id ? 'Ativo' : 'Previsto, não ativável'}</span><div class="muted">${esc(m.descricao)}</div></div>`).join('');
  const a = p.aprendizagem;
  $('#progresso').innerHTML = `<h3>Progresso de aprendizagem</h3>${medidor('Lições', a.concluidas, a.total, v => num(v, 0)).replace('cheia', '')}<button class="secundario" data-ir="aprender">Continuar a aprender</button>`;
  $('#posicoes').innerHTML = (p.erro_precos ? `<p class="aviso">${esc(p.erro_precos)}</p>` : '') + (p.posicoes.length ? `<table>
    <tr><th>Ativo</th><th class="n">Quantidade</th><th class="n">Custo</th><th class="n">Preço atual</th><th class="n">Saio se descer até</th><th class="n">Vale agora</th><th class="n">Resultado</th></tr>
    ${p.posicoes.map(x => `<tr><td>${nome(sigla(x.par), x.nome)}</td><td class="n">${qtd(x.quantidade)}</td><td class="n">${eur(x.custo)}</td><td class="n">${preco(x.preco_atual)}</td><td class="n">${x.stop ? preco(x.stop) : 'Por definir'}</td><td class="n">${eur(x.valor_liquido)}</td><td class="n ${cls(x.resultado_eur)}">${eur(x.resultado_eur)}</td></tr>`).join('')}</table>`
    : '<p class="muted">Não tens nada registado. Não é obrigatório ter o dinheiro investido.</p>');
  const H = p.historico;
  $('#historico').innerHTML = H.length ? `<table><tr><th>Decisão</th><th>Data</th><th class="n">Quantidade</th><th class="n">Preço</th><th class="n">Comissão</th><th>Porquê</th><th></th></tr>
    ${H.map(d => { const al = JSON.parse(d.alertas || '[]'), op = d.tipo !== 'nao_operar'; return `<tr class="${d.anulada ? 'anulada' : ''}"><td>${{compra: 'Compra', venda: 'Venda', nao_operar: 'Não operar'}[d.tipo]} ${esc(sigla(d.par))}</td>
      <td>${new Date(d.data).toLocaleString('pt-PT', {dateStyle: 'short', timeStyle: 'short'})}</td><td class="n">${op ? qtd(d.quantidade) : '—'}</td><td class="n">${op ? preco(d.preco) : '—'}</td><td class="n">${op ? eur(d.comissao_eur) : '—'}</td>
      <td><span>${esc(d.justificacao)}${al.length ? `<span class="aviso bloco">${al.map(esc).join(' ')}</span>` : ''}${d.anulada ? `<span class="bloco">Anulada: ${esc(d.motivo_anulacao)}</span>` : ''}</span></td>
      <td>${d.anulada ? '' : `<button class="ligacao" data-anular="${d.id}">Anular</button>`}</td></tr>`; }).join('')}</table>` : '<p class="muted">Ainda sem registos.</p>';
  document.querySelectorAll('[data-anular]').forEach(b => b.onclick = async () => {
    const motivo = prompt('Porque queres anular este registo? Fica no histórico como anulado.');
    if (!motivo) return;
    try { await api('/api/decisoes/anular', {id: Number(b.dataset.anular), motivo}); carregarPlano(); } catch (e) { alert(e.message); }
  });
});

const F = $('#form-decisao');
const agoraLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
function ajustarTipo() {
  F.querySelectorAll('.op').forEach(l => l.hidden = F.tipo.value === 'nao_operar');
  if (F.tipo.value === 'venda') F.querySelector('.so-compra').hidden = true;
}
F.tipo.onchange = ajustarTipo;
async function prepararRegisto() {
  if (!F.data.value) F.data.value = agoraLocal();
  ajustarTipo();
  if (!$('#pares').children.length) try { $('#pares').innerHTML = (await api('/api/mercado')).mercados.map(m => `<option value="${esc(m.par)}">${esc(m.nome || NOMES[m.base] || m.base)}</option>`).join(''); } catch { /* a lista é só uma ajuda */ }
}
// Aceita o nome, a sigla ou o código completo: «NVIDIA», «NVDA» ou «NVDA.EUR».
function acharPar(t) {
  const q = t.trim().toLowerCase(), os = [...$('#pares').children];
  return (os.find(o => o.value.toLowerCase() === q) || os.find(o => sigla(o.value).toLowerCase() === q || o.textContent.toLowerCase() === q))?.value || t;
}
function anexar(s) {
  simAnexada = s; F.reset();
  const t = v => String(v).includes('e') ? Number(v).toFixed(10).replace(/0+$/, '').replace('.', ',') : String(v).replace('.', ',');
  F.par.value = s.par; F.quantidade.value = t(s.quantidade_recebida);  // a comissão sai da cripto recebida
  F.preco.value = t(s.preco_estimado);
  F.comissao_eur.value = t(s.custos.comissao_compra_eur); F.stop.value = t(Number(s.risco.preco_stop.toPrecision(6)));
  F.data.value = agoraLocal(); $('#msg-decisao').textContent = '';
  $('#sim-anexada').textContent = `Preenchido com a simulação de ${s.nome || s.cripto}. Troca pelos valores reais depois de comprares.`;
  mostrar('registar');
}
F.onsubmit = async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(F)), bt = F.querySelector('[type=submit]');
  d.par = acharPar(d.par);
  if (simAnexada && simAnexada.par === d.par.toUpperCase()) d.simulacao = simAnexada;
  bt.disabled = true;  // evita registos a dobrar
  try {
    const r = await api('/api/decisoes', d);
    F.reset(); simAnexada = null; $('#sim-anexada').textContent = ''; prepararRegisto();
    $('#msg-decisao').innerHTML = '<span class="ganho">Registo guardado.</span>' + (r.alertas.length ? ` <span class="aviso">${r.alertas.map(esc).join(' ')}</span>` : '');
  } catch (err) { $('#msg-decisao').innerHTML = `<span class="perda">${esc(err.message)}</span>`; }
  bt.disabled = false;
};

const carregarLicoes = () => carregar('#licoes', async el => {
  const {licoes, concluidas} = await api('/api/licoes');
  el.innerHTML = licoes.map(l => `<details class="ativo licao"><summary><span class="ativo-nome">${esc(l.titulo)}</span><span></span><span class="estado ${concluidas[l.id] ? 'cumpre' : ''}">${concluidas[l.id] ? 'Lida' : 'Por ler'}</span></summary><p>${esc(l.texto)}</p>
    ${concluidas[l.id] ? '' : `<button class="secundario" data-id="${esc(l.id)}">Já li</button>`}</details>`).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = async () => { b.disabled = true; try { await api('/api/licoes', {id: b.dataset.id}); } catch (e) { alert(e.message); } carregarLicoes(); });
});

const FI = $('#form-imposto');
function calcularImposto() {
  const g = lerNum(FI.ganho.value), p = lerNum(FI.perdas.value), d = lerNum(FI.dias.value), r = $('#res-imposto');
  if (![g, p, d].every(Number.isFinite) || g < 0 || p < 0 || d < 0) return r.textContent = 'Preenche com números positivos.';
  if (FI.tipo.value === 'bolsa') {
    const fora = d >= 2922 ? 0.3 : d >= 1826 ? 0.2 : d > 730 ? 0.1 : 0, imposto = Math.max(0, g - p) * (1 - fora) * 0.28;
    return r.innerHTML = `Imposto estimado: <strong>${eur(imposto)}</strong>${fora ? `, já com ${num(fora * 100, 0)} % do ganho excluído por teres guardado` : ''}. Ficas com ${eur(g - p - imposto)} depois de perdas e imposto.`;
  }
  if (d >= 365) return r.textContent = 'Regra geral: 0 €. Detido há 365 dias ou mais, e as perdas destas vendas também não contam.';
  const base = Math.max(0, g - p);
  r.innerHTML = `Imposto estimado: <strong>${eur(base * 0.28)}</strong>. Ficas com ${eur(g - p - base * 0.28)} depois de perdas e imposto.`;
}
FI.oninput = calcularImposto; FI.onsubmit = e => e.preventDefault(); calcularImposto();

$('#form-periodico').onsubmit = e => {
  e.preventDefault();
  const f = e.target; $('#res-periodico').innerHTML = '';
  carregar('#res-periodico', async el => {
    const r = await api('/api/periodico?' + new URLSearchParams({par: f.par.value, montante: lerNum(f.montante.value), semanas: f.semanas.value}));
    el.innerHTML = `<p>Investias <strong>${eur(r.investido)}</strong> em ${r.compras} compras.</p>
      <dl class="num"><dt>Aos poucos</dt><dd>${eur(r.periodico.valor_final)} <span class="${cls(r.periodico.resultado)}">(${eur(r.periodico.resultado)})</span></dd>
      <dt>Tudo no início</dt><dd>${eur(r.de_uma_vez.valor_final)} <span class="${cls(r.de_uma_vez.resultado)}">(${eur(r.de_uma_vez.resultado)})</span></dd><dt>Pior momento, aos poucos</dt><dd>${eur(r.periodico.pior_momento)}</dd></dl>
      <div id="graf-dca"></div><p class="muted">${esc(r.nota)}</p>`;
    grafico($('#graf-dca'), [{nome: 'Valor', classe: 'l1', valores: r.serie.map(s => s.valor)}, {nome: 'Investido', classe: 'l2', valores: r.serie.map(s => s.investido)}], r.serie.map(s => `Semana ${s.semana}`), eur);
  });
};

// Os ficheiros precisam da palavra-passe, por isso não podem ser ligações simples.
document.querySelectorAll('[data-ficheiro]').forEach(b => b.onclick = async () => {
  try {
    const r = await pedir('/api/exportar/' + b.dataset.ficheiro);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || 'Não consegui criar o ficheiro.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await r.blob()); a.download = 'crypto-mentor-' + b.dataset.ficheiro; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) { alert(e.message); }
});

$('#form-entrar').onsubmit = async e => {
  e.preventDefault();
  const bt = e.target.querySelector('button'); bt.disabled = true;
  cofre.guardar(e.target.chave.value.trim());
  try { await api('/api/licoes'); e.target.reset(); location.reload(); }
  catch (err) { cofre.guardar(''); $('#msg-entrar').textContent = err.message; }
  bt.disabled = false;
};
$('#sair').onclick = () => { cofre.guardar(''); location.reload(); };

if (cofre.ler()) mostrar(location.hash.slice(1) || 'hoje', false);
else { document.body.classList.add('fora'); $('#entrar').hidden = false; }
