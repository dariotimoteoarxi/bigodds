"""O xG melhora os mercados de golos? Teste fora da amostra dentro de 2026/27 (a única época com xG no football-data).

Para cada jogo, a previsão atual da app (golos de cada equipa: modelos hg/ag de data/modelos.json, com as odds do jogo)
é comparada com a mesma previsão misturada com uma previsão só de xG (ataque xG da equipa x xG concedido pelo adversário,
só com jogos anteriores da época). O peso do xG aprende-se na 1.ª metade da época e mede-se na 2.ª.
Mercados medidos: "equipa marca" (o mais escolhido) e total de golos 1,5 / 2,5. Uso: python3 especialista_xg.py
"""
import csv, json, math, os, sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "app"))
from features import entry, features, league_entry, num, predict_mu  # noqa: E402

DATA = os.path.join(HERE, "app", "data")
LEAGUES = ("E0", "SP1", "I1", "D1", "F1", "P1")
MIN_XG, SHRINK = 5, 4
W_GRID = [i / 20 for i in range(0, 17)]


def read(div, season):
    rows = [r for r in csv.DictReader(open(os.path.join(DATA, f"{div}_{season}.csv"), encoding="utf-8-sig")) if num(r, "FTHG") is not None]
    return sorted(rows, key=lambda r: datetime.strptime(r["Date"], "%d/%m/%Y"))


def market(row):
    mk, q = {}, [num(row, c) for c in ("AvgH", "AvgD", "AvgA")]
    if None not in q:
        s = sum(1 / x for x in q)
        mk.update(pH=1 / q[0] / s, pD=1 / q[1] / s, pA=1 / q[2] / s)
    q = [num(row, c) for c in ("Avg>2.5", "Avg<2.5")]
    if None not in q:
        mk["po"] = (1 / q[0]) / (1 / q[0] + 1 / q[1])
    return mk


def xg_mu(before, h, a):
    """Golos esperados de cada lado só pelo xG da época (encolhido para a média da liga), ou None se houver poucos jogos."""
    xs = [r for r in before if num(r, "HxG") is not None and num(r, "AxG") is not None]
    if len(xs) < 40:
        return None
    lh, la = sum(num(r, "HxG") for r in xs) / len(xs), sum(num(r, "AxG") for r in xs) / len(xs)
    avg = (lh + la) / 2

    def rate(t, for_):
        v = [num(r, "HxG" if (r["HomeTeam"] == t) == for_ else "AxG") for r in xs if t in (r["HomeTeam"], r["AwayTeam"])]
        return None if len(v) < MIN_XG else (sum(v) + SHRINK * avg) / (len(v) + SHRINK) / avg

    ah, dh, aa, da = rate(h, True), rate(h, False), rate(a, True), rate(a, False)
    if None in (ah, dh, aa, da):
        return None
    return lh * ah * da, la * aa * dh


def pois_ll(mu, k):
    return -mu + k * math.log(mu) - math.lgamma(k + 1)


def p_over(mu, line):
    k = int(line)
    return 1 - sum(math.exp(-mu) * mu ** i / math.factorial(i) for i in range(k + 1))


def collect(modelos):
    M, out = modelos["models"], []
    for div in LEAGUES:
        prev, cur = read(div, "2526"), read(div, "2627")
        for i, r in enumerate(cur):
            rows = prev + cur[:i]
            h, a = r["HomeTeam"], r["AwayTeam"]
            H = [e for x in rows if h in (x["HomeTeam"], x["AwayTeam"]) for e in [entry(x, h)] if e]
            A = [e for x in rows if a in (x["HomeTeam"], x["AwayTeam"]) for e in [entry(x, a)] if e]
            L = [e for x in rows for e in [league_entry(x)] if e]
            ft = features(H, A, L, market(r))
            xm = xg_mu(cur[:i], h, a)
            if not ft or not xm:
                continue
            out.append({"d": datetime.strptime(r["Date"], "%d/%m/%Y"), "div": div, "mh": predict_mu(M["hg"], ft), "ma": predict_mu(M["ag"], ft),
                        "xh": xm[0], "xa": xm[1], "gh": int(num(r, "FTHG")), "ga": int(num(r, "FTAG"))})
    return sorted(out, key=lambda g: g["d"])


def blend(g, w):
    return g["mh"] ** (1 - w) * g["xh"] ** w, g["ma"] ** (1 - w) * g["xa"] ** w


def score(games, w):
    """Log-verosimilhança dos golos, perda log de 'equipa marca' e acerto na faixa das apostas (74–88%)."""
    ll, lls, band = 0.0, 0.0, [0, 0]
    for g in games:
        bh, ba = blend(g, w)
        ll += pois_ll(bh, g["gh"]) + pois_ll(ba, g["ga"])
        for mu, k in ((bh, g["gh"]), (ba, g["ga"])):
            p = 1 - math.exp(-mu)
            lls += math.log(p if k > 0 else 1 - p)
            if 0.74 <= p <= 0.88:
                band[0] += 1; band[1] += k > 0
        tot = bh + ba
        for line in (1.5, 2.5):
            p = p_over(tot, line)
            lls += math.log(p if g["gh"] + g["ga"] > line else 1 - p)
    return ll / len(games), lls / len(games), band


def main():
    modelos = json.load(open(os.path.join(DATA, "modelos.json")))
    games = collect(modelos)
    half = len(games) // 2
    train, test = games[:half], games[half:]
    w = max(W_GRID, key=lambda w: score(train, w)[0])
    print(f"jogos com xG suficiente: {len(games)} (aprendo em {len(train)} até {train[-1]['d']:%d/%m}, testo em {len(test)})")
    print(f"peso do xG aprendido na 1.ª metade: {w:.2f}")
    for name, ww in (("atual", 0.0), (f"com xG {w:.2f}", w)):
        ll, lls, band = score(test, ww)
        print(f"  {name:12s} golos LL {ll:.4f} · mercados LL {lls:.4f} · 'equipa marca' 74–88%: {band[1]}/{band[0]}"
              f" = {band[1] / max(band[0], 1):.1%}")
    # estabilidade: o mesmo peso por liga no teste
    for div in LEAGUES:
        t = [g for g in test if g["div"] == div]
        if t:
            d = score(t, w)[0] - score(t, 0.0)[0]
            print(f"  {div:4s} {len(t):3d} jogos · ganho de LL por jogo {d:+.4f}")
    return w


if __name__ == "__main__":
    # verificação rápida das contas
    assert abs(p_over(2.0, 1.5) - (1 - math.exp(-2) * 3)) < 1e-9
    main()
