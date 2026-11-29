"""Estatísticas da ficha de jogo: forma, médias, percentagens, tendências, confronto direto e classificação.

Tudo é contado nos ficheiros do football-data (época anterior e atual da liga, mais as épocas antigas do repositório
para o confronto direto). Só os resultados exatos e o 1X2 do modelo são previstos: saem dos golos esperados do
especialista (g["mu"]) por Poisson, os mesmos números que dão os mercados de golos da ficha.
"""
import csv, math, os
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
HIST = os.path.join(os.path.dirname(HERE), "data", "football-data")  # épocas antigas (só para o confronto direto)
N = 10            # janela das médias, percentagens e tendências
N_LOCAL_MIN = 5   # jogos em casa/fora necessários para mostrar a versão só em casa/fora
H2H_N = 5


def _f(r, k):
    try:
        return float(r.get(k) or "")
    except (TypeError, ValueError):
        return None


def _date(s):
    for fmt in ("%d/%m/%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(s, fmt)
        except (TypeError, ValueError):
            pass
    return None


def jogos(rows, team):
    """Jogos já jogados de uma equipa, do ponto de vista dela, por ordem cronológica (sem repetidos)."""
    out, seen = [], set()
    for r in rows:
        if team not in (r.get("HomeTeam"), r.get("AwayTeam")) or _f(r, "FTHG") is None or _f(r, "FTAG") is None:
            continue
        d = _date(r.get("Date"))
        key = (r.get("Date"), r.get("HomeTeam"))
        if d is None or key in seen:
            continue
        seen.add(key)
        casa = r["HomeTeam"] == team
        a, b = ("H", "A") if casa else ("A", "H")
        out.append({"data": d, "casa": casa, "adv": r["AwayTeam"] if casa else r["HomeTeam"],
                    "gm": _f(r, f"FT{a}G"), "gs": _f(r, f"FT{b}G"), "gm1": _f(r, f"HT{a}G"), "gs1": _f(r, f"HT{b}G"),
                    "cf": _f(r, f"{a}C"), "ca": _f(r, f"{b}C"), "am": _f(r, f"{a}Y"), "aa": _f(r, f"{b}Y"),
                    "rb": _f(r, f"{a}ST"), "rs": _f(r, f"{b}ST")})
    return sorted(out, key=lambda g: g["data"])


def _res(g):
    return "V" if g["gm"] > g["gs"] else "E" if g["gm"] == g["gs"] else "D"


def forma(gs, n=5):
    return [{"r": _res(g), "s": f"{g['gm']:.0f}-{g['gs']:.0f}", "loc": "C" if g["casa"] else "F", "adv": g["adv"],
             "d": g["data"].strftime("%d/%m")} for g in gs[-n:]]


def _avg(gs, fn):
    xs = [v for v in (fn(g) for g in gs) if v is not None]
    return round(sum(xs) / len(xs), 2) if xs else None


def _sum(*vals):
    return None if None in vals else sum(vals)


MEDIAS = (("gm", "Golos marcados", lambda g: g["gm"]), ("gs", "Golos sofridos", lambda g: g["gs"]),
          ("g1", "Golos na 1.ª parte (jogo)", lambda g: _sum(g["gm1"], g["gs1"])),
          ("cf", "Cantos a favor", lambda g: g["cf"]), ("ca", "Cantos contra", lambda g: g["ca"]),
          ("am", "Amarelos da equipa", lambda g: g["am"]), ("at", "Amarelos no jogo", lambda g: _sum(g["am"], g["aa"])),
          ("rb", "Remates à baliza", lambda g: g["rb"]))


def medias(gs):
    out = {k: _avg(gs, fn) for k, _, fn in MEDIAS}
    out["n"] = len(gs)
    return out


def pontos(gs):
    return sum(3 if _res(g) == "V" else 1 if _res(g) == "E" else 0 for g in gs)


# condições contadas por jogo: (id, rótulo da tabela, função -> True/False/None)
CONDS = (
    ("o15", "Mais de 1,5 golos", lambda g: g["gm"] + g["gs"] > 1.5),
    ("o25", "Mais de 2,5 golos", lambda g: g["gm"] + g["gs"] > 2.5),
    ("o35", "Mais de 3,5 golos", lambda g: g["gm"] + g["gs"] > 3.5),
    ("btts", "Ambas marcam", lambda g: g["gm"] > 0 and g["gs"] > 0),
    ("ht", "Golo na 1.ª parte", lambda g: None if g["gm1"] is None else g["gm1"] + g["gs1"] > 0),
    ("marcou", "Marcou", lambda g: g["gm"] > 0),
    ("limpa", "Não sofreu", lambda g: g["gs"] == 0),
    ("c85", "Mais de 8,5 cantos", lambda g: None if None in (g["cf"], g["ca"]) else g["cf"] + g["ca"] > 8.5),
    ("y35", "Mais de 3,5 amarelos", lambda g: None if None in (g["am"], g["aa"]) else g["am"] + g["aa"] > 3.5),
)


def contagem(gs):
    out = {}
    for k, _, fn in CONDS:
        vals = [v for v in (fn(g) for g in gs) if v is not None]
        out[k] = [sum(vals), len(vals)]
    return out


# tendências: frases para sequências (os últimos L seguidos) e para taxas (k dos últimos n)
TREND = (  # (família, id, condição, frase da taxa, frase da sequência)
    ("res", "vitoria", lambda g: g["gm"] > g["gs"], "Ganhou {k} dos últimos {n} jogos{c}", "Ganhou os últimos {L} jogos{c}"),
    ("res", "invicto", lambda g: g["gm"] >= g["gs"], "Não perdeu em {k} dos últimos {n} jogos{c}", "{L} jogos seguidos sem perder{c}"),
    ("res", "derrota", lambda g: g["gm"] < g["gs"], "Perdeu {k} dos últimos {n} jogos{c}", "Perdeu os últimos {L} jogos{c}"),
    ("res", "sem_ganhar", lambda g: g["gm"] <= g["gs"], None, "Sem ganhar há {L} jogos{c}"),
    ("ataque", "marcou", lambda g: g["gm"] > 0, "Marcou em {k} dos últimos {n} jogos{c}", "Marcou nos últimos {L} jogos{c}"),
    ("ataque", "em_branco", lambda g: g["gm"] == 0, "Ficou em branco em {k} dos últimos {n} jogos{c}", "Sem marcar há {L} jogos{c}"),
    ("defesa", "sofreu", lambda g: g["gs"] > 0, "Sofreu golos em {k} dos últimos {n} jogos{c}", "Sofreu golos nos últimos {L} jogos{c}"),
    ("defesa", "limpa", lambda g: g["gs"] == 0, "Não sofreu golos em {k} dos últimos {n} jogos{c}", "{L} jogos seguidos sem sofrer{c}"),
    ("total", "o25", lambda g: g["gm"] + g["gs"] > 2.5, "Mais de 2,5 golos em {k} dos últimos {n} jogos{c}", "Mais de 2,5 golos nos últimos {L} jogos{c}"),
    ("total", "u25", lambda g: g["gm"] + g["gs"] < 2.5, "Menos de 2,5 golos em {k} dos últimos {n} jogos{c}", "Menos de 2,5 golos nos últimos {L} jogos{c}"),
    ("btts", "btts", lambda g: g["gm"] > 0 and g["gs"] > 0, "As duas equipas marcaram em {k} dos últimos {n} jogos{c}", "As duas equipas marcaram nos últimos {L} jogos{c}"),
    ("ht", "ht_golo", lambda g: None if g["gm1"] is None else g["gm1"] + g["gs1"] > 0, "Houve golo na 1.ª parte em {k} dos últimos {n} jogos{c}", "Golo na 1.ª parte nos últimos {L} jogos{c}"),
    ("ht", "ht_zero", lambda g: None if g["gm1"] is None else g["gm1"] + g["gs1"] == 0, "Chegou ao intervalo a 0-0 em {k} dos últimos {n} jogos{c}", "0-0 ao intervalo nos últimos {L} jogos{c}"),
    ("cantos", "c85", lambda g: None if None in (g["cf"], g["ca"]) else g["cf"] + g["ca"] > 8.5, "Mais de 8,5 cantos em {k} dos últimos {n} jogos{c}", None),
    ("cantos", "c95m", lambda g: None if None in (g["cf"], g["ca"]) else g["cf"] + g["ca"] < 9.5, "Menos de 9,5 cantos em {k} dos últimos {n} jogos{c}", None),
    ("amarelos", "y35", lambda g: None if None in (g["am"], g["aa"]) else g["am"] + g["aa"] > 3.5, "Mais de 3,5 amarelos em {k} dos últimos {n} jogos{c}", None),
    ("amarelos", "y45m", lambda g: None if None in (g["am"], g["aa"]) else g["am"] + g["aa"] < 4.5, "Menos de 4,5 amarelos em {k} dos últimos {n} jogos{c}", None),
)
RATE_MIN, RATE_N, STREAK_MIN = 0.8, 6, 4


def tendencias(gs, casa, n_max=4):
    """As sequências e taxas mais fortes de uma equipa, no geral e só em casa (ou só fora), com a contagem."""
    cands = []
    for ctx, sub in (("", gs), (" em casa" if casa else " fora", [g for g in gs if g["casa"] == casa])):
        last = sub[-N:]
        for fam, tid, fn, rate_txt, seq_txt in TREND:
            vals = [fn(g) for g in last]
            vals = [v for v in vals if v is not None]
            if seq_txt:
                L = 0
                for g in reversed(sub):
                    v = fn(g)
                    if not v:
                        break
                    L += 1
                if L >= STREAK_MIN:
                    cands.append({"fam": fam, "id": tid, "txt": seq_txt.format(L=L, c=ctx), "k": L, "n": L, "forca": 0.8 + min(L, 10) / 25})
            if rate_txt and len(vals) >= RATE_N:
                k = sum(vals)
                if k / len(vals) >= RATE_MIN:
                    cands.append({"fam": fam, "id": tid, "txt": rate_txt.format(k=k, n=len(vals), c=ctx), "k": k, "n": len(vals),
                                  "forca": k / len(vals) + len(vals) / 200})
    best = {}
    for c in sorted(cands, key=lambda c: -c["forca"]):
        best.setdefault(c["fam"], c)  # uma frase por família: não repete "ganhou 4" e "não perdeu 4"
    return [{"txt": c["txt"], "k": c["k"], "n": c["n"]} for c in sorted(best.values(), key=lambda c: -c["forca"])[:n_max]]


def h2h(rows, h, a, n=H2H_N):
    """Últimos confrontos diretos (qualquer campo), do mais recente para o mais antigo."""
    out, seen = [], set()
    for r in rows:
        if {r.get("HomeTeam"), r.get("AwayTeam")} != {h, a} or _f(r, "FTHG") is None:
            continue
        d = _date(r.get("Date"))
        if d is None or (r["Date"], r["HomeTeam"]) in seen:
            continue
        seen.add((r["Date"], r["HomeTeam"]))
        c = _sum(_f(r, "HC"), _f(r, "AC"))
        y = _sum(_f(r, "HY"), _f(r, "AY"))
        out.append({"d": d, "data": d.strftime("%d/%m/%Y"), "casa": r["HomeTeam"], "fora": r["AwayTeam"],
                    "s": f"{_f(r, 'FTHG'):.0f}-{_f(r, 'FTAG'):.0f}",
                    "ht": f"{_f(r, 'HTHG'):.0f}-{_f(r, 'HTAG'):.0f}" if _f(r, "HTHG") is not None else None,
                    "cantos": None if c is None else int(c), "amarelos": None if y is None else int(y)})
    out.sort(key=lambda x: x["d"], reverse=True)
    for x in out:
        x.pop("d")
    return out[:n]


def tabela(rows):
    """Classificação completa da época (só jogos já jogados)."""
    t, seen = {}, set()
    for r in rows:
        hg, ag = _f(r, "FTHG"), _f(r, "FTAG")
        if hg is None or ag is None or (r.get("Date"), r.get("HomeTeam")) in seen:
            continue
        seen.add((r.get("Date"), r.get("HomeTeam")))
        for team, gf, ga in ((r["HomeTeam"], hg, ag), (r["AwayTeam"], ag, hg)):
            x = t.setdefault(team, {"equipa": team, "j": 0, "v": 0, "e": 0, "d": 0, "gm": 0, "gs": 0, "pts": 0})
            x["j"] += 1
            x["gm"] += int(gf)
            x["gs"] += int(ga)
            if gf > ga:
                x["v"] += 1
                x["pts"] += 3
            elif gf == ga:
                x["e"] += 1
                x["pts"] += 1
            else:
                x["d"] += 1
    out = sorted(t.values(), key=lambda x: (-x["pts"], -(x["gm"] - x["gs"]), -x["gm"], x["equipa"]))
    for i, x in enumerate(out):
        x["pos"] = i + 1
    return out


def placares(lh, la, n=5, maxg=8):
    """Resultados exatos mais prováveis e 1X2 / golos pela Poisson dos golos esperados."""
    ph = [math.exp(-lh) * lh ** i / math.factorial(i) for i in range(maxg + 1)]
    pa = [math.exp(-la) * la ** j / math.factorial(j) for j in range(maxg + 1)]
    cells = [(i, j, ph[i] * pa[j]) for i in range(maxg + 1) for j in range(maxg + 1)]
    s = sum(v for *_, v in cells)
    cells = [(i, j, v / s) for i, j, v in cells]
    p = lambda cond: round(sum(v for i, j, v in cells if cond(i, j)), 3)
    return {"top": [{"s": f"{i}-{j}", "p": round(v, 3)} for i, j, v in sorted(cells, key=lambda c: -c[2])[:n]],
            "1": p(lambda i, j: i > j), "X": p(lambda i, j: i == j), "2": p(lambda i, j: i < j),
            "o25": p(lambda i, j: i + j > 2), "btts": p(lambda i, j: i > 0 and j > 0)}


def media_liga(rows, n=380):
    """Médias por jogo da liga nos últimos n jogos com estatísticas."""
    rs = [r for r in rows if _f(r, "FTHG") is not None][-n:]
    g = lambda fn: _avg(rs, fn)
    return {"golos": g(lambda r: _sum(_f(r, "FTHG"), _f(r, "FTAG"))), "g1": g(lambda r: _sum(_f(r, "HTHG"), _f(r, "HTAG"))),
            "cantos": g(lambda r: _sum(_f(r, "HC"), _f(r, "AC"))), "amarelos": g(lambda r: _sum(_f(r, "HY"), _f(r, "AY"))), "n": len(rs)}


_HIST = {}


def historico(div):
    """Épocas antigas da liga guardadas no repositório (lidas uma vez por execução)."""
    if div not in _HIST:
        rows = []
        try:
            names = sorted(f for f in os.listdir(HIST) if f.startswith(div + "_") and f.endswith(".csv"))
        except OSError:
            names = []
        for fn in names:
            try:
                with open(os.path.join(HIST, fn), encoding="utf-8-sig") as fh:
                    rows += [r for r in csv.DictReader(fh) if r.get("Date")]
            except (OSError, UnicodeDecodeError, csv.Error):
                continue
        _HIST[div] = rows
    return _HIST[div]


def _resumo(h, a, H, A, mu, liga):
    """Três ou quatro frases curtas a partir dos números (o "porquê" do prognóstico)."""
    out = []
    if len(H) >= 5 and len(A) >= 5:
        out.append(f"{h} somou {pontos(H[-5:])} de 15 pontos nos últimos 5 jogos; {a} somou {pontos(A[-5:])}.")
    if mu.get("hg") is not None and mu.get("ag") is not None:
        mais = h if mu["hg"] > mu["ag"] else a
        out.append(f"Espero mais golos de {mais}: {_n(mu['hg'])} para {h} e {_n(mu['ag'])} para {a}.")
    hc = [g for g in H if g["casa"]][-5:]
    af = [g for g in A if not g["casa"]][-5:]
    if len(hc) >= 3 and len(af) >= 3:
        out.append(f"{h} ganhou {sum(_res(g) == 'V' for g in hc)} dos últimos {len(hc)} em casa; "
                   f"{a} ganhou {sum(_res(g) == 'V' for g in af)} dos últimos {len(af)} fora.")
    if mu.get("c") is not None and liga.get("cantos"):
        out.append(f"Cantos esperados {_n(mu['c'])} (a liga tem {_n(liga['cantos'])} por jogo); amarelos {_n(mu.get('y'))} "
                   f"(liga {_n(liga.get('amarelos'))}).")
    return out


def _n(x):
    return "–" if x is None else format(x, ".1f").replace(".", ",")


def ficha(game, rows_lg, hist=()):
    """Estatísticas da ficha de um jogo. rows_lg: época anterior + atual da liga (nas taças, das duas ligas)."""
    h, a = game["home"], game["away"]
    rows = list(hist) + list(rows_lg)
    H, A = jogos(rows_lg, h), jogos(rows_lg, a)
    if not H or not A:
        return None
    mu = game.get("mu") or {}
    liga = media_liga(rows_lg)
    ex = {"cantos": mu.get("c"), "amarelos": mu.get("y"), "g1": mu.get("ht"),
          "golos": round(mu["hg"] + mu["ag"], 2) if mu.get("hg") is not None and mu.get("ag") is not None else None}
    team = lambda gs, casa: {
        "forma": forma(gs), "pontos5": pontos(gs[-5:]),
        "medias": medias(gs[-N:]), "medias_local": medias([g for g in gs if g["casa"] == casa][-N:]),
        "conta": contagem(gs[-N:]),
        "conta_local": contagem([g for g in gs if g["casa"] == casa][-N:]) if sum(g["casa"] == casa for g in gs[-3 * N:]) >= N_LOCAL_MIN else None,
        "tendencias": tendencias(gs, casa)}
    out = {"casa": team(H, True), "fora": team(A, False), "liga": liga, "esperado": ex,
           "h2h": h2h(rows, h, a), "resumo": _resumo(h, a, H, A, mu, liga)}
    if mu.get("hg") is not None and mu.get("ag") is not None:
        out["placares"] = placares(mu["hg"], mu["ag"])
        out["golos"] = {"casa": round(mu["hg"], 2), "fora": round(mu["ag"], 2)}
    mk = game.get("mk") or {}
    if mk.get("pH") is not None:
        out["mercado"] = {"1": round(mk["pH"], 3), "X": round(mk.get("pD") or 0, 3), "2": round(mk["pA"], 3),
                          "fonte": "Elo" if game.get("mk_fonte") == "Elo" else "odds"}
    return out


LABELS = {"medias": [(k, t) for k, t, _ in MEDIAS], "conta": [(k, t) for k, t, _ in CONDS]}
