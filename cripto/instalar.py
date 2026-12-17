"""Publicação da Crypto Mentor: cria as tabelas cripto_* na D1 do Bigodds e escreve o wrangler.toml. Pode correr as vezes que quiseres."""
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.append(os.path.join(os.path.dirname(AQUI), 'cloud'))


def tabelas():
    with open(os.path.join(AQUI, 'core.js'), encoding='utf-8') as f:
        bloco = f.read().split('export const SCHEMA = [')[1].split('];')[0]
    return [s.strip() for s in bloco.split('`') if s.strip().startswith('create table if not exists cripto_')]


if __name__ == '__main__':
    from cf import CF
    cf, qs = CF(), tabelas()
    assert len(qs) == 5, qs
    for q in qs:
        cf.query(q)
    with open(os.path.join(AQUI, 'wrangler.toml'), 'w', encoding='utf-8') as f:
        f.write(f'''name = "crypto-mentor"
pages_build_output_dir = "web"
compatibility_date = "2025-01-01"

[[d1_databases]]
binding = "DB"
database_name = "bigodds"
database_id = "{cf.db}"

[[kv_namespaces]]
binding = "KV"  # só leitura: o canal de avisos do Bigodds
id = "{cf.kv}"
''')
    print('Tabelas da Crypto Mentor prontas.')
