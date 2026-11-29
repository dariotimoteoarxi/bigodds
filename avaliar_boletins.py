"""Avaliação dos boletins publicados: acerto real contra o previsto, por mercado e por dia.

Uso: python3 avaliar_boletins.py AAAA-MM-DD AAAA-MM-DD   (de, até; inclusive)
Os boletins vêm das linhas "boletim ..." dos registos da nuvem (GitHub Actions, gh com sessão iniciada) e ficam
em results/boletins/<dia>.txt; os resultados vêm da ESPN. Escreve results/avaliacao_<de>_<ate>.json.
"""
import sys, re, glob, os, json, difflib, subprocess
from datetime import date, datetime, timedelta
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'app'))
import live, elo
from arbitros import norm

D0, D1 = (date.fromisoformat(x) for x in sys.argv[1:3])
LOGS = os.path.join(HERE, 'results', 'boletins')
os.makedirs(LOGS, exist_ok=True)


def buscar(dia):
    """Linha "boletim <dia>" de uma análise completa desse dia (correm às :00 e às :30)."""
    path = os.path.join(LOGS, f'{dia}.txt')
    if os.path.exists(path):
        return
    runs = json.loads(subprocess.run(['gh', 'run', 'list', '-w', 'Bigodds', '-L', '1000', '--created', str(dia),
                                      '--json', 'databaseId,createdAt'], capture_output=True, text=True, cwd=HERE).stdout or '[]')
    runs = [r for r in runs if r['createdAt'][14:16] in ('00', '30', '25', '55')]
    for r in sorted(runs, key=lambda r: r['createdAt'], reverse=True)[:12]:
        log = subprocess.run(['gh', 'run', 'view', str(r['databaseId']), '--log'], capture_output=True, text=True, cwd=HERE).stdout
        m = re.search(r'(boletim ' + str(dia) + r' · .*)', log)
        if m:
            open(path, 'w').write(m.group(1) + '\n')
            return
    print('sem boletim encontrado para', dia)


d = D0
while d <= D1:
    buscar(d)
    d += timedelta(days=1)
S = None
INV = {v: k for k, v in elo.ALIASES.items()}
picks = {}
for f in sorted(glob.glob(os.path.join(LOGS, '*.txt'))):
    for line in open(f):
        m = re.match(r'boletim (\d{4}-\d{2}-\d{2}) · (.*)', line.strip())
        if m and m.group(2) and D0 <= date.fromisoformat(m.group(1)) <= D1:
            picks[m.group(1)] = [p.strip() for p in m.group(2).split('|') if p.strip()]
sim = lambda a, b: difflib.SequenceMatcher(None, norm(INV.get(a, a)), norm(b)).ratio()
rows = []
for day, ps in sorted(picks.items()):
    evs = []
    for div in list(live.SLUG):
        try:
            evs += [dict(live._state(e), div=div) for e in live.scoreboard(div, day.replace('-', ''))]
        except Exception:
            pass
    for p in ps:
        m = re.match(r'(.+?): (.+) (\d+)%$', p)
        home, label, pp = m.group(1), m.group(2), int(m.group(3)) / 100
        s = max(evs, key=lambda e: sim(home, e['home_espn']), default=None)
        if not s or sim(home, s['home_espn']) < 0.6 or s['estado'] != 'post':
            rows.append((day, home, label, pp, None, 'sem resultado')); continue
        hg, ag = s['hg'], s['ag']
        ht = sum(1 for e in s['eventos'] if e['tipo'] == 'golo' and live._minute(e['min'])[0] <= 45)
        yel, cor = s['amarelos'], [int(x) if x not in (None, '') else None for x in (s.get('cantos') or [None, None])]
        team = None
        tm = None if label.startswith('1.ª parte') else re.match(r'(.+?): (mais|menos) de ([\d,]+) (golos|amarelos|cantos)$', label)
        if tm:
            side = 0 if sim(tm.group(1), s['home_espn']) >= sim(tm.group(1), s['away_espn']) else 1
            line_ = float(tm.group(3).replace(',', '.'))
            v = {'golos': (hg, ag), 'amarelos': yel, 'cantos': cor}[tm.group(4)][side]
            ok = None if v is None else int(v > line_ if tm.group(2) == 'mais' else v < line_)
            kind = 'equipa ' + tm.group(4) + (' mais' if tm.group(2) == 'mais' else ' menos')
        elif label.startswith('1.ª parte: mais de 0,5'):
            ok, kind = int(ht > 0), 'golo 1.ª parte'
        elif (gm := re.match(r'(Mais|Menos) de ([\d,]+) (amarelos|cantos)$', label)):
            line_ = float(gm.group(2).replace(',', '.'))
            tot = sum(yel) if gm.group(3) == 'amarelos' else (None if None in cor else sum(cor))
            ok = None if tot is None else int(tot > line_ if gm.group(1) == 'Mais' else tot < line_)
            kind = gm.group(3) + ' ' + gm.group(1).lower()
        elif label.endswith(' ou empate') or label.endswith(' ganha'):
            t = label.rsplit(' ou empate', 1)[0].rsplit(' ganha', 1)[0]
            a, b = (hg, ag) if sim(t, s['home_espn']) >= sim(t, s['away_espn']) else (ag, hg)
            ok, kind = (int(a >= b), 'dupla hipótese') if 'empate' in label else (int(a > b), 'favorito ganha')
        else:
            ok, kind = None, '?'
        rows.append((day, home, label, pp, ok, kind + (' [taça]' if s['div'] in live.CUPS else ''), f"{s['home_espn']} {hg}-{ag} {s['away_espn']} | int {ht} | am {yel} | cantos {cor}"))
json.dump(rows, open(os.path.join(HERE, 'results', f'avaliacao_{D0}_{D1}.json'), 'w'), ensure_ascii=False)
done = [r for r in rows if r[4] is not None]
if not done:
    sys.exit(f"apostas publicadas: {len(rows)} · ainda nenhuma com resultado")
print(f"apostas publicadas: {len(rows)} · com resultado: {len(done)} · certas: {sum(r[4] for r in done)} ({100*sum(r[4] for r in done)/len(done):.1f}%) · previsto {100*sum(r[3] for r in done)/len(done):.1f}%")
from collections import defaultdict
by = defaultdict(list)
for r in done: by[r[5]].append(r)
for k, v in sorted(by.items(), key=lambda kv: -len(kv[1])):
    print(f"  {k:28s} {len(v):3d}  real {100*sum(x[4] for x in v)/len(v):5.1f}%  previsto {100*sum(x[3] for x in v)/len(v):5.1f}%")
days = defaultdict(list)
for r in done: days[r[0]].append(r[4])
full = [all(v) for v in days.values() if len(v) >= 2]
print(f"dias: {len(days)} · dias com tudo certo: {sum(all(v) for v in days.values())} · duplas (2 primeiras) certas: {sum(all(v[:2]) for v in days.values() if len(v)>=2)}/{sum(1 for v in days.values() if len(v)>=2)}")
for r in done:
    if r[4] == 0: print('  FALHOU', r[0], r[2], '·', r[6])
import random; random.seed(1)
for r in random.sample(done, min(6, len(done))): print('  amostra', r[0], r[2], r[4], '·', r[6])
print("sem resultado:", [(r[0], r[1], r[2]) for r in rows if r[4] is None])
