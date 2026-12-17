// Tarefa do GitHub (de 5 em 5 min à hora do Bigodds ao vivo, de 30 em 30 fora dela): envia os avisos de cada pessoa para o telemóvel.
// Usa as mesmas contas da app (core.js). Não escreve nos registos o que enviou nem os canais: o repositório é público.
import { avisosNovos, feitosRobo, hoje, robo } from './core.js';

export async function enviarAviso(canal, a) {
  const r = await fetch('https://ntfy.sh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ topic: canal, title: a.titulo, message: a.texto, priority: a.urgente ? 5 : 3, click: 'https://crypto-mentor.pages.dev/' }) });
  if (!r.ok) throw new Error('ntfy ' + r.status);
}

export async function avisar(env, precos, enviar = enviarAviso, agora = Date.now()) {
  const contas = (await env.DB.prepare('select dono, canal, vistos from cripto_avisos where ativo=1 and canal is not null').all()).results;
  const hora = Number(new Date(agora).toLocaleString('en-GB', { timeZone: 'Europe/Lisbon', hour: '2-digit', hourCycle: 'h23' }));
  const feitos = contas.length ? await feitosRobo(env, agora) : [];
  let enviados = 0, falhas = 0;
  for (const c of contas) try {  // a falha de uma conta não trava as outras
    if (c.vistos == null) {  // acabou de ligar: a mensagem de teste segue pelo mesmo caminho dos avisos
      await enviar(c.canal, { chave: 'teste', titulo: 'Crypto Mentor', texto: 'Está a funcionar: os avisos das tuas moedas vão chegar aqui, com a app fechada.' }); enviados++;
    }
    const { novos, depois } = avisosNovos({ ...await hoje(env, c.dono, precos), robo: feitos }, JSON.parse(c.vistos || '{}'), agora, hora);
    for (const a of novos) {
      try { await enviar(c.canal, a); depois[a.chave] = { enviado: agora, ultimo: agora }; enviados++; } catch { falhas++; }  // fica por marcar: tenta na próxima
    }
    const v = JSON.stringify(depois);
    if (v !== c.vistos) await env.DB.prepare('update cripto_avisos set vistos=? where dono=?').bind(v, c.dono).run();
  } catch { falhas++; }
  return { contas: contas.length, enviados, falhas };
}

// A D1 vista do GitHub, com a mesma forma que tem dentro da Cloudflare.
async function d1(token, conta) {
  const api = async (caminho, corpo) => {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${conta}/d1/database${caminho}`, { method: corpo ? 'POST' : 'GET', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: corpo && JSON.stringify(corpo) });
    if (!r.ok) throw new Error('D1 ' + r.status);
    return (await r.json()).result;
  };
  const id = (await api('?name=bigodds')).find(d => d.name === 'bigodds').uuid;
  const stmt = (sql, params = []) => ({ bind: (...a) => stmt(sql, a), all: async () => (await api(`/${id}/query`, { sql, params }))[0],
    first: async () => (await api(`/${id}/query`, { sql, params }))[0].results[0] ?? null, run: async () => (await api(`/${id}/query`, { sql, params }))[0] });
  return { prepare: sql => stmt(sql) };
}
async function precosAgora(env) {
  const b = await env.DB.prepare("select valor from cripto_analise where chave='base'").first(), pares = JSON.parse(b.valor).mercados.map(m => m.par).filter(p => !p.includes('.'));  // a bolsa não está na Binance
  const r = await fetch('https://data-api.binance.vision/api/v3/ticker/bookTicker?symbols=' + encodeURIComponent(JSON.stringify(pares)), { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('Binance ' + r.status);
  return Object.fromEntries((await r.json()).map(x => [x.symbol, { bid: Number(x.bidPrice), ask: Number(x.askPrice) }]));
}

if (process.argv[1]?.endsWith('avisar.mjs')) {
  const env = { DB: await d1(process.env.CLOUDFLARE_API_TOKEN, process.env.CLOUDFLARE_ACCOUNT_ID) };
  const precos = await precosAgora(env);  // sem preços do momento falha à vista, em vez de vigiar com preços velhos
  try { console.log('robô (dinheiro a fingir):', (await robo(env, precos)).join(', ') || 'nada a fazer'); }
  catch (e) { console.log('robô falhou:', e.message); process.exitCode = 1; }  // não pode travar os avisos
  const r = await avisar(env, precos);
  console.log(`avisos da Crypto Mentor: ${r.contas} contas ligadas, ${r.enviados} enviados, ${r.falhas} falhas`);
  if (r.falhas) process.exitCode = 1;
}
