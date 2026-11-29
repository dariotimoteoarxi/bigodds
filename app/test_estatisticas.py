"""Testes das estatísticas da ficha de jogo. Uso: cd app && python3 test_estatisticas.py"""
import re
from estatisticas import contagem, ficha, h2h, jogos, medias, placares, prognosticos, tabela, tendencias


def jogo(d, h, a, hg, ag, hth=0, hta=0, hc=5, ac=4, hy=2, ay=2, hst=4, ast=3):
    return {"Date": d, "HomeTeam": h, "AwayTeam": a, "FTHG": str(hg), "FTAG": str(ag), "HTHG": str(hth), "HTAG": str(hta),
            "HC": str(hc), "AC": str(ac), "HY": str(hy), "AY": str(ay), "HST": str(hst), "AST": str(ast)}


rows = [
    jogo("02/08/2026", "Alfa", "Beta", 2, 1, 1, 0),
    jogo("09/08/2026", "Gama", "Alfa", 0, 0),
    jogo("16/08/2026", "Alfa", "Delta", 3, 0, 2, 0, hc=8),
    jogo("23/08/2026", "Beta", "Alfa", 1, 1, 0, 1),
    jogo("30/08/2026", "Alfa", "Gama", 1, 0, 0, 0, hy=1, ay=1),
    jogo("06/09/2026", "Delta", "Alfa", 0, 2, 0, 1),
    jogo("13/09/2026", "Beta", "Gama", 2, 2, 1, 1),
    jogo("20/09/2026", "Delta", "Beta", 1, 0, 1, 0),
    {"Date": "27/09/2026", "HomeTeam": "Alfa", "AwayTeam": "Beta", "FTHG": "", "FTAG": ""},  # ainda por jogar
    jogo("02/08/2026", "Alfa", "Beta", 2, 1, 1, 0),  # repetido (época atual e cópia do repositório): conta uma vez
]

A = jogos(rows, "Alfa")
assert len(A) == 6 and A[0]["casa"] and A[1]["adv"] == "Gama" and not A[1]["casa"]
assert A[2]["gm"] == 3 and A[2]["cf"] == 8 and A[5]["gm"] == 2 and A[5]["gs"] == 0  # fora: os golos trocam de lado
m = medias(A)
assert m["n"] == 6 and m["gm"] == round(9 / 6, 2) and m["gs"] == round(2 / 6, 2)
c = contagem(A)
assert c["marcou"] == [5, 6] and c["limpa"] == [4, 6] and c["o25"] == [2, 6] and c["btts"] == [2, 6] and c["ht"] == [4, 6]

# sequência de 4 sem perder (V, E, V, V nos últimos) e "não sofreu" em casa
tr = [t["txt"] for t in tendencias(A, True)]
assert any(t.startswith("5 jogos seguidos sem perder") or t.startswith("6 jogos seguidos sem perder") for t in tr), tr
assert len({t.split()[0] for t in tr}) >= 1 and len(tr) <= 4

hh = h2h(rows, "Alfa", "Beta")
assert [x["data"] for x in hh] == ["23/08/2026", "02/08/2026"] and hh[0]["s"] == "1-1" and hh[1]["cantos"] == 9

tb = tabela(rows)
assert tb[0]["equipa"] == "Alfa" and tb[0]["pts"] == 14 and tb[0]["j"] == 6 and tb[0]["v"] == 4 and tb[0]["e"] == 2
assert [r["pos"] for r in tb] == list(range(1, len(tb) + 1)) and sum(r["v"] for r in tb) == sum(r["d"] for r in tb)

p = placares(1.6, 1.0)
assert abs(p["1"] + p["X"] + p["2"] - 1) < 0.01 and p["top"][0]["s"] == "1-0" and p["1"] > p["2"]
assert len(p["top"]) == 5 and all(p["top"][i]["p"] >= p["top"][i + 1]["p"] for i in range(4))

f = ficha({"home": "Alfa", "away": "Beta", "mu": {"hg": 1.6, "ag": 1.0, "c": 9.3, "y": 4.1, "ht": 1.1},
           "mk": {"pH": 0.5, "pD": 0.26, "pA": 0.24}}, rows)
assert f["casa"]["forma"][-1]["r"] == "V" and f["fora"]["pontos5"] == 2 and f["placares"]["top"][0]["s"] == "1-0"
assert f["mercado"]["fonte"] == "odds" and f["esperado"]["golos"] == 2.6 and len(f["resumo"]) >= 2
assert f["casa"]["conta_local"] is None  # menos de 5 jogos em casa: não mostra a versão só em casa
assert ficha({"home": "Alfa", "away": "Ninguém"}, rows) is None  # sem jogos de uma das equipas

# todos os prognósticos: grupos, seleções registáveis válidas e linhas calibradas do especialista
esp = [{"key": "ht+0.5", "p": 0.71, "label": "1.ª parte: mais de 0,5 golos"},
       {"key": "c+8.5", "p": 0.6, "line": 8.5, "linhas": [[7.5, 0.74], [8.5, 0.6], [9.5, 0.45]]},
       {"key": "hc-4.5", "p": 0.78, "line": 4.5, "linhas": [[2.5, 0.2], [4.5, 0.78], [9.5, 0.99]]},
       {"key": "y-4.5", "p": 0.66, "line": 4.5, "linhas": [[4.5, 0.66]], "veto": "Árbitro rigoroso (X): não aconselho esta aposta."},
       {"key": "fav", "p": 0.55, "label": "Alfa ganha"}]
pg = prognosticos({"home": "Alfa", "away": "Beta", "mu": {"hg": 1.6, "ag": 1.0, "ht": 1.1, "g2": 1.5}, "especialista": esp})
G = {g["grupo"]: g["linhas"] for g in pg}
assert list(G) == ["Golos", "1.ª parte", "2.ª parte", "Cantos", "Cartões", "Resultado"], list(G)
SEL = re.compile(r"^esp:(ht[+-]\d\.5|g2[+-]\d\.5|hs|as|dc|[cy][+-]\d{1,2}\.5|y1[+-]\d\.5|[ha][cy]-\d\.5|go[+-]\d\.5|btts[+-]|fav)$")  # = server.ESP_SEL
assert all(SEL.match(r["s"]) for g in pg for r in g["linhas"] if r["s"]), [r["s"] for g in pg for r in g["linhas"] if r["s"] and not SEL.match(r["s"])]
assert all(0 <= r["p"] <= 1 for g in pg for r in g["linhas"])
gol = {r["l"]: r for r in G["Golos"]}
assert abs(gol["Mais de 2,5 golos"]["p"] + gol["Menos de 2,5 golos"]["p"] - 1) < 0.002 and gol["Mais de 0,5 golos"]["p"] > 0.9
assert gol["Alfa marca"]["c"] == 0 and gol["Ambas marcam: sim"]["s"] == "esp:btts+"
ht = G["1.ª parte"][0]
assert ht["p"] == 0.71 and ht["c"] == 1 and ht["s"] == "esp:ht+0.5"  # a calibrada do especialista, não a Poisson
assert [r["s"] for r in G["Cantos"]] == ["esp:c+7.5", "esp:c+8.5", "esp:c+9.5", "esp:hc-4.5"]  # por equipa só dentro da faixa útil
assert G["Cartões"][0]["n"].startswith("Árbitro") and G["Resultado"][0]["l"] == "Alfa ganha" and G["Resultado"][0]["c"] == 1
assert all(r["n"].startswith("Nem sempre") for r in G["2.ª parte"])
assert "prognosticos" in ficha({"home": "Alfa", "away": "Beta", "mu": {"hg": 1.6, "ag": 1.0}}, rows)
print("ok")
