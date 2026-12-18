// Regista uma decisão na conta que tem os avisos ligados, pela mesma validação da app (core.js). Serve para o dono pedir um registo
// sem escrever a palavra-passe. Os valores vêm no segredo CRIPTO_REGISTO e nada da conta vai para os registos: o repositório é público.
import { registar } from './core.js';
import { d1 } from './avisar.mjs';

const env = { DB: await d1(process.env.CLOUDFLARE_API_TOKEN, process.env.CLOUDFLARE_ACCOUNT_ID) };
const contas = (await env.DB.prepare('select dono from cripto_avisos where ativo=1').all()).results;
if (contas.length !== 1) throw new Error(`esperava uma conta com avisos ligados, há ${contas.length}`);  // nunca adivinha em que conta gravar
const conta = () => env.DB.prepare('select count(*) as n from cripto_decisoes where dono=? and anulada=0').bind(contas[0].dono).first();
const antes = (await conta()).n;
await registar(env, contas[0].dono, JSON.parse(process.env.CRIPTO_REGISTO));
console.log(`registo guardado: ${antes} -> ${(await conta()).n} decisões`);
