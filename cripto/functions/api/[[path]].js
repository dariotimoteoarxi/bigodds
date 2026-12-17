// Todas as rotas /api/* da Crypto Mentor (a lógica está em cripto/core.js).
import { handle } from '../../core.js';

export const onRequest = ({ request, env }) => handle(request, env);
