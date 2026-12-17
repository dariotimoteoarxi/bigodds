const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v, min, max = min) => Number(v).toLocaleString('pt-PT', {minimumFractionDigits: min, maximumFractionDigits: max});
const eur = (v, d = 2) => v == null ? '—' : num(Math.abs(v) < 0.5 * 10 ** -d ? 0 : v, d) + ' €';
const preco = v => v == null ? '—' : v < 0.01 ? num(v, 2, 8) + ' €' : eur(v, v < 1 ? 4 : 2);
const qtd = v => num(v, 0, 8);
const pct = (v, d = 1) => v == null ? '—' : (v > 0 ? '+' : '') + num(v * 100, d) + ' %';
const cls = v => v > 0.004 ? 'ganho' : v < -0.004 ? 'perda' : '';
const lista = xs => xs.length ? '<ul>' + xs.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : '<p class="muted">Nada a assinalar.</p>';
const fontes = fs => `<p class="fontes">Fontes: ${fs.map(f => `${esc(f.fonte)}, ${new Date(f.obtido_em).toLocaleString('pt-PT')}`).join('; ')}</p>`;
// «42.406» é ambíguo (milhares ou decimais?): devolve NaN e o ecrã pede para corrigir.
const lerNum = t => { t = String(t).trim(); return !t || /^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t) ? NaN : Number(t.replace(',', '.')); };
const NOMES = {BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'XRP', ADA: 'Cardano', BNB: 'BNB', DOGE: 'Dogecoin', LTC: 'Litecoin', TRX: 'Tron', LINK: 'Chainlink', DOT: 'Polkadot', AVAX: 'Avalanche', SUI: 'Sui', XLM: 'Stellar', NEAR: 'Near', BCH: 'Bitcoin Cash', SHIB: 'Shiba Inu'};
const nome = b => NOMES[b] ? `${NOMES[b]} <span class="muted">${esc(b)}</span>` : esc(b);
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
// Preços do momento, pedidos por este aparelho ao endereço público da Binance: todas as moedas, para não revelar quais tens.
let pares = null, precosVivos = null;
async function precosAgora() {
  if (precosVivos && Date.now() - precosVivos.t < 20000) return precosVivos.v;
  try {
    if (!pares?.length) { const r = await pedir('/api/pares'); if (!r.ok) return ''; pares = await r.json(); }
    const r = await fetch('https://data-api.binance.vision/api/v3/ticker/bookTicker?symbols=' + encodeURIComponent(JSON.stringify(pares)), {signal: AbortSignal.timeout(5000), referrerPolicy: 'no-referrer'});
    if (!r.ok) return '';
    precosVivos = {t: Date.now(), v: JSON.stringify(Object.fromEntries((await r.json()).map(x => [x.symbol, [Number(x.bidPrice), Number(x.askPrice)]])))};
    return precosVivos.v;
  } catch { return ''; }  // sem eles a app usa os da última análise e avisa
}
async function api(url, body) {
  const r = await pedir(url, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}
    : {headers: /^\/api\/(hoje|plano|simular)/.test(url) ? {'x-precos': await precosAgora()} : {}});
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

const VISTAS = {hoje: () => carregarHoje(), mercado: () => carregarMercado(), oportunidades: () => carregarOport(), plano: () => carregarPlano(), registar: () => prepararRegisto(), aprender: () => carregarLicoes()};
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
  if (b) Promise.resolve(mostrar(b.dataset.vista || b.dataset.ir)).then(() => b.dataset.alvo && $(b.dataset.alvo).scrollIntoView());
});

// Gráfico de linhas simples com leitura ao passar o dedo ou o rato.
function grafico(el, series, rotulos, fmt) {
  const L = 600, A = 150, todos = series.flatMap(s => s.valores);
  let min = Math.min(...todos), max = Math.max(...todos);
  const folga = (max - min || Math.abs(max) * 0.1 || 1) * 0.12; min -= folga; max += folga;
  const n = rotulos.length, x = i => n > 1 ? i / (n - 1) * L : L / 2, y = v => A - (v - min) / (max - min) * A;
  el.className = 'grafico'; el.tabIndex = 0; el.setAttribute('role', 'img');
  el.setAttribute('aria-label', series.map(s => `${s.nome}: de ${fmt(s.valores[0])} a ${fmt(s.valores.at(-1))}`).join('; '));
  el.innerHTML = `${series.length > 1 ? `<div class="legenda">${series.map(s => `<span><i class="${s.classe}"></i>${esc(s.nome)}</span>`).join('')}</div>` : ''}
    <svg viewBox="0 0 ${L} ${A}" preserveAspectRatio="none" aria-hidden="true">
      ${series.map(s => `<polyline class="${s.classe}" points="${s.valores.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>`).join('')}
      <line class="mira" y1="0" y2="${A}" hidden></line></svg>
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

const carregarHoje = () => carregar('#hoje-corpo', async el => {
  const h = await api('/api/hoje'), B = h.banca, K = h.criterios, dif = B.atual - B.inicial;
  const por = e => (K?.ativos || []).filter(a => a.estado === e), ok = por('cumpre'), esp = por('esperar');
  const [titulo, texto] = !K ? ['Sem preços agora', 'A fonte de preços não respondeu. Não decidas nada sem preços atuais e tenta daqui a pouco.']
    : h.bloqueios.length ? ['Pausa nas compras', h.bloqueios.join(' ')]
    : ok.length ? [`${ok.length} ${ok.length === 1 ? 'moeda passa' : 'moedas passam'} nas regras`, 'Toca na moeda para veres porquê e quanto pôr, no máximo. Passar nas regras não garante ganho.']
    : ['Esperar', `Hoje nenhuma moeda passa nas regras.${K.mercado_a_subir ? '' : ' O mercado em geral está em queda.'} Não comprar também protege o teu dinheiro.`];
  const s = h.contexto.sentimento;
  el.innerHTML = `
    <div class="topo-hoje">
      <article class="cartao escuro"><div class="r">A tua banca</div><div class="grande">${eur(B.atual)}</div>
        <div>${dif >= 0.005 ? 'Ganho' : dif <= -0.005 ? 'Perda' : 'Sem alteração'} ${Math.abs(dif) >= 0.005 ? `de ${eur(Math.abs(dif))} (${pct(dif / B.inicial)})` : ''} desde os ${eur(B.inicial)} iniciais</div>
        ${B.serie.length > 1 ? '<div id="graf-banca"></div>' : '<p class="r">A evolução aparece aqui depois do primeiro registo.</p>'}</article>
      <article class="cartao tinto"><div class="r">Compro hoje?</div><div class="veredicto">${esc(titulo)}</div><p>${esc(texto)}</p>
        ${s ? `<p class="muted">Sentimento do mercado: ${esc(s.classe)} (${s.valor} em 100).</p>` : ''}</article>
    </div>
    ${h.alertas.length ? `<article class="cartao alertas"><h3>Precisa da tua atenção</h3><ul>${h.alertas.map(a => `<li><span class="estado ${a.nivel === 'alta' ? 'evitar' : 'atencao'}">${a.nivel === 'alta' ? 'Urgente' : 'Aviso'}</span> ${esc(a.texto)}</li>`).join('')}</ul></article>` : ''}
    ${h.primeira_vez ? `<article class="cartao comeco"><h3>Começa por aqui</h3><ol>
      <li>Lê as lições. São curtas. <button class="ligacao" data-ir="aprender">Abrir lições</button></li>
      <li>Experimenta uma compra a fingir, sem gastar nada. <button class="ligacao" data-ir="oportunidades">Simular</button></li>
      <li>Só depois, se quiseres, compra na tua plataforma e regista aqui. <button class="ligacao" data-ir="registar">Registar</button></li></ol></article>`
      : '<p class="acoes"><button class="primario" data-ir="registar">Registar compra ou venda</button></p>'}
    <p><button class="ligacao" data-ir="plano" data-alvo="#avisos">Avisos no telemóvel</button></p>
    <article class="cartao"><h3>Os teus travões</h3>
      <p>Em cada compra aceitas perder cerca de <strong>${eur(h.perda_aceite)}</strong> se correr mal, ${num(h.risco_pct * 100, 1)} % da tua banca. Numa queda brusca podes perder mais.</p>
      ${medidor('Perdas deste mês', h.perdas_mes, h.limites.perda_max_mensal, eur)}
      ${medidor('Dinheiro investido', B.investido, h.limites.exposicao_max, eur)}
      ${medidor('Compras e vendas em 7 dias', h.operacoes_7d, h.limites.max_operacoes_semana, v => num(v, 0))}</article>
    <h2>Moedas</h2>
    <p class="muted">Toca numa moeda para veres porquê, quanto pôr e como teria corrido no passado.${h.atualizado ? ` Análise de ${new Date(h.atualizado).toLocaleString('pt-PT', {dateStyle: 'short', timeStyle: 'short'})}, ${h.precos_de ? 'com os preços dessa hora' : 'preços deste momento'}.` : ''}</p>
    ${ok.map(a => ativoHtml(a, K)).join('')}${esp.slice(0, 4).map(a => ativoHtml(a, K)).join('')}
    ${esp.length > 4 ? `<details class="grupo"><summary>Mais moedas para esperar (${esp.length - 4})</summary>${esp.slice(4).map(a => ativoHtml(a, K)).join('')}</details>` : ''}
    <details class="grupo"><summary>Moedas a evitar (${por('evitar').length})</summary>${por('evitar').map(a => ativoHtml(a, K)).join('')}</details>
    <h2>Notícias que podem mexer com o mercado</h2>${noticiasHtml(h.noticias)}
    <p><button class="secundario" data-ir="mercado">Ver todo o mercado</button></p>
    <p class="aviso-legal"><strong>Antes de depositares dinheiro:</strong> há informação de que a Binance deixou de aceitar compras de residentes na UE em julho de 2026. <button class="ligacao" data-ir="aprender" data-alvo="#dinheiro">Lê o guia de dinheiro e impostos</button></p>`;
  if (B.serie.length > 1) grafico($('#graf-banca'), [{nome: 'Banca', classe: 'l1', valores: B.serie.map(p => p.valor)}], B.serie.map(p => dia(p.data)), eur);
  el.querySelectorAll('[data-simular]').forEach(b => b.onclick = () => { parPedido = b.dataset.simular; montantePedido = b.dataset.montante; mostrar('oportunidades'); });
});
let parPedido = null, montantePedido = '';

let dadosNoticias = null, dadosMercado = null;
function carregarMercado() {
  carregar('#mercado-corpo', async el => {
    const m = dadosMercado = await api('/api/mercado'), c = m.contexto, g = c.global, s = c.sentimento, b = c.btc;
    el.innerHTML = `<div class="kpis">
      ${b ? `<div class="kpi destaque"><div class="r">Bitcoin</div><div class="v">${preco(b.preco)}</div><div class="r">Em ${esc(b.regime)}. ${pct(b.queda_do_maximo)} desde o máximo de um ano.</div></div>` : ''}
      ${g ? `<div class="kpi tinto"><div class="r">Valor de todo o mercado</div><div class="v">${num(g.capitalizacao_eur / 1e9, 0)} mil M€</div><div class="r">${pct(g.var24h)} em 24 h</div></div>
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
  const f = $('#filtro-mercados').value, ms = dadosMercado.mercados.filter(m => f === 'todos' || (f === 'novos' ? m.novo : m.liquido));
  $('#mercados').innerHTML = ms.length ? `<table><tr><th>Ativo</th><th class="n">Preço</th><th class="n">24 h</th><th class="n">Volume 24 h</th><th class="n">Diferença compra/venda</th><th>Avisos</th></tr>
    ${ms.map(m => `<tr><td>${nome(m.base)}</td><td class="n">${preco(m.preco)}</td><td class="n ${cls(m.var24h)}">${pct(m.var24h)}</td><td class="n">${eur(m.volume_24h_eur, 0)}</td><td class="n">${m.spread == null ? '—' : num(m.spread * 100, 2) + ' %'}</td><td>${m.avisos.map(esc).join(' ') || 'Sem avisos'}</td></tr>`).join('')}</table>`
    : '<p class="muted">Nenhum mercado em euros aberto nos últimos 120 dias.</p>';
  rotularTabelas();
}
$('#filtro-noticias').onchange = desenharNoticias;
$('#filtro-mercados').onchange = desenharMercados;

const carregarOport = () => carregar('#lista-oport', async el => {
  const [ops, p] = await Promise.all([api('/api/oportunidades'), api('/api/plano')]);
  const sugerido = Math.min(p.limites.max_por_operacao, 10);
  el.innerHTML = ops.map(o => `
    <article class="cartao oport" data-par="${esc(o.par)}">
      <div class="topo"><h3>${nome(o.cripto)}</h3><span class="num">${preco(o.preco)}</span>
        ${[['24 h', o.var24h], ['7 dias', o.var7], ['30 dias', o.var30]].map(([t, v]) => `<span class="num muted">${t} <span class="${cls(v)}">${pct(v)}</span></span>`).join('')}</div>
      <div class="muted">Tendência: ${esc(o.tendencia)}</div>
      <div class="colunas"><div><strong>Porque merece análise</strong>${lista(o.sinais)}</div><div><strong>Riscos</strong>${lista(o.riscos)}</div></div>
      <details><summary>Dados usados</summary><dl class="num">
        <dt>Média de 20 dias</dt><dd>${preco(o.dados.mm20)}</dd><dt>Média de 50 dias</dt><dd>${preco(o.dados.mm50)}</dd>
        <dt>Mínimo e máximo de 90 dias</dt><dd>${preco(o.dados.min90)} e ${preco(o.dados.max90)}</dd>
        <dt>Oscilação diária típica</dt><dd>${num(o.dados.vol30_diaria * 100, 1)} %</dd><dt>Volume em 24 h</dt><dd>${eur(o.dados.volume_24h_eur, 0)}</dd></dl>${fontes(o.fontes)}</details>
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
    <p>${s.estado === 'cumpre' ? '<strong class="ganho">Esta moeda passa nas regras hoje.</strong> Isso não garante ganho.' : `<strong class="perda">${s.estado === 'evitar' ? 'Evitar' : 'Esperar'}: hoje esta moeda não passa nas regras.</strong> Isto é só um exercício.`}</p>
    ${s.regras_falhadas.length ? `<p>O que falta:</p>${lista(s.regras_falhadas)}` : ''}
    <p>${s.limites.dentro ? 'O montante cabe nos teus limites.' : `<strong class="perda">O montante passa os teus limites.</strong> ${s.limites.falhas.map(esc).join(' ')}`}</p>
    <div class="colunas">
      <div><strong>Operação</strong><dl class="num"><dt>Gastas</dt><dd>${eur(s.exposicao_total_eur)}</dd><dt>Quantidade</dt><dd>${qtd(s.quantidade)} ${esc(s.cripto)}</dd>
        <dt>Preço</dt><dd>${preco(s.preco_estimado)}</dd><dt>Comissões (compra e venda)</dt><dd>${eur(c.comissao_compra_eur + c.comissao_venda_estimada_eur)}</dd>
        <dt>Diferença entre comprar e vender</dt><dd>${num(c.spread_pct * 100, 3)} %</dd><dt>Só ganhas acima de</dt><dd>${preco(r.preco_equilibrio)}</dd></dl></div>
      <div><strong>Sai se acontecer isto</strong>${lista(s.invalidacao)}</div>
      ${r.alertas.length ? `<div><strong class="aviso">Atenção</strong>${lista(r.alertas)}</div>` : ''}</div>
    <table><tr><th>E se, em 7 dias…</th><th class="n">Preço</th><th class="n">Recebes</th><th class="n">Resultado</th></tr>
      ${Object.values(r.cenarios).map(x => `<tr><td>${esc(x.descricao)}</td><td class="n">${preco(x.preco)}</td><td class="n">${eur(x.valor_liquido)}</td><td class="n ${cls(x.resultado_eur)}">${eur(x.resultado_eur)} (${pct(x.resultado_pct)})</td></tr>`).join('')}</table>
    <details><summary>Como colocar a ordem, passo a passo</summary><ol>${s.guia.map(x => `<li>${esc(x)}</li>`).join('')}</ol></details>${fontes(s.fontes)}
    <button class="secundario usar">Registar com base nesta simulação</button></div>`;
}

function desenharAvisos(c) {
  $('#avisos').innerHTML = `<h3>Avisos no telemóvel</h3>
    <p>${c.ativo ? 'Ligados. Funcionam com a app fechada, mas podem atrasar cerca de 30 minutos ou falhar: põe também a ordem de saída na tua plataforma.' : 'Recebe um aviso quando uma moeda tua chegar ao preço de saída, der sinal de saída ou tiver uma notícia grave, e quando uma moeda passar a cumprir as regras.'}</p>
    ${c.ativo && c.do_bigodds ? '<p class="muted">Chegam pelo mesmo canal do Bigodds: não precisas de configurar nada.</p>' : ''}
    ${c.ativo && !c.do_bigodds ? `<ol><li>Instala a app <strong>ntfy</strong> (Play Store ou App Store).</li><li>Na app, toca em <strong>+</strong> e escreve este canal: <strong class="canal">${esc(c.canal)}</strong></li></ol>` : ''}
    ${c.ativo ? '<p class="muted">O nome do canal é secreto: quem o souber vê os avisos, que referem as tuas moedas e preços de saída, mas nunca quanto tens. Passam pelo serviço ntfy.sh.</p>' : ''}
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
    <dt>Comissão da plataforma</dt><dd>${num(L.comissao_pct, 0, 3)} %</dd></dl>
    <details><summary>Alterar limites</summary><form id="form-limites" class="formulario" novalidate>
      ${Object.entries({capital_inicial: 'Capital inicial (€, até 100)', max_por_operacao: 'Máximo por compra (€)', exposicao_max: 'Máximo investido ao todo (€)', perda_max_por_operacao: 'Perda máxima por compra (€)',
        perda_max_mensal: 'Perda máxima por mês (€)', max_operacoes_semana: 'Operações em 7 dias', comissao_pct: 'Comissão da tua plataforma (%)'}).map(([k, t]) => `<label>${t}<input name="${k}" inputmode="decimal" value="${num(L[k], 0, 3)}"></label>`).join('')}
      <div class="largo"><button class="primario">Guardar limites</button></div><p class="largo" id="msg-limites" role="status"></p></form></details>`;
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
    ${p.posicoes.map(x => `<tr><td>${nome(x.par.slice(0, -3))}</td><td class="n">${qtd(x.quantidade)}</td><td class="n">${eur(x.custo)}</td><td class="n">${preco(x.preco_atual)}</td><td class="n">${x.stop ? preco(x.stop) : 'Por definir'}</td><td class="n">${eur(x.valor_liquido)}</td><td class="n ${cls(x.resultado_eur)}">${eur(x.resultado_eur)}</td></tr>`).join('')}</table>`
    : '<p class="muted">Não tens moedas registadas. Não é obrigatório ter o dinheiro investido.</p>');
  const H = p.historico;
  $('#historico').innerHTML = H.length ? `<table><tr><th>Decisão</th><th>Data</th><th class="n">Quantidade</th><th class="n">Preço</th><th class="n">Comissão</th><th>Porquê</th><th></th></tr>
    ${H.map(d => { const al = JSON.parse(d.alertas || '[]'), op = d.tipo !== 'nao_operar'; return `<tr class="${d.anulada ? 'anulada' : ''}"><td>${{compra: 'Compra', venda: 'Venda', nao_operar: 'Não operar'}[d.tipo]} ${esc(d.par.slice(0, -3))}</td>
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
  if (!$('#pares').children.length) try { $('#pares').innerHTML = (await api('/api/mercado')).mercados.map(m => `<option value="${esc(m.par)}">`).join(''); } catch { /* a lista é só uma ajuda */ }
}
function anexar(s) {
  simAnexada = s; F.reset();
  const t = v => String(v).includes('e') ? Number(v).toFixed(10).replace(/0+$/, '').replace('.', ',') : String(v).replace('.', ',');
  F.par.value = s.par; F.quantidade.value = t(Number((s.quantidade * (1 - s.custos.comissao_pct / 100)).toFixed(10)));  // a comissão sai da cripto recebida
  F.preco.value = t(s.preco_estimado);
  F.comissao_eur.value = t(s.custos.comissao_compra_eur); F.stop.value = t(Number(s.risco.preco_stop.toPrecision(6)));
  F.data.value = agoraLocal(); $('#msg-decisao').textContent = '';
  $('#sim-anexada').textContent = `Preenchido com a simulação de ${s.par}. Troca pelos valores reais depois de comprares.`;
  mostrar('registar');
}
F.onsubmit = async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(F)), bt = F.querySelector('[type=submit]');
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
