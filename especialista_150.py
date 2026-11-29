"""Odds de 1,50+: em que mercados o modelo acerta o que promete na faixa de 60–72%? (só mede, não exporta nada)

Mesmos dados e modelos do teste oficial (especialista_v2.py): treino 2021/22–2024/25, teste 2025/26–2026/27,
calibração aprendida no treino e aplicada no teste. Para cada mercado e faixa mostra o previsto, o real e o
lucro por aposta se entrasses exatamente à odd mínima (1,02 / prob.): positivo = o mercado aguenta odds de 1,50.
Uso: python3 especialista_150.py
"""
import json, os, sys
import numpy as np, pandas as pd
from sklearn.linear_model import PoissonRegressor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "app"))
from especialista_v2 import TRAIN, build, pav, cal_apply  # noqa: E402
from features import MODEL_COLS, negbin_over  # noqa: E402

LINES = json.load(open(os.path.join(HERE, "app", "data", "modelos.json")))["lines"]
BANDS = ((0.60, 0.64), (0.64, 0.68), (0.68, 0.72), (0.72, 0.76))


def fit(D, tr, fam, target):
    cols = MODEL_COLS[fam]
    m = PoissonRegressor(alpha=1e-4, max_iter=500).fit(D.loc[tr, cols], D.loc[tr, target])
    mu = m.predict(D[cols])
    return mu, float(np.mean((D.loc[tr, target] - mu[tr]) ** 2 / mu[tr]))


def candidates(D, tr):
    cand = {}
    for fam, side_ok in (("c", "+-"), ("y", "+-"), ("hc", "-"), ("ac", "-"), ("hy", "-")):
        mu, disp = fit(D, tr, fam, "y_" + fam)
        tgt = D["y_" + fam].values
        for side in side_ok:
            cand[fam + side] = {}
            for line in LINES[fam]:
                po = np.array([negbin_over(a, line, disp) for a in mu])
                cand[fam + side][line] = (po, tgt > line) if side == "+" else (1 - po, tgt < line)
    for key, fam, tgt in (("hs", "hg", D.y_hg > 0.5), ("as", "ag", D.y_ag > 0.5), ("g2+", "g2", D.y_g2 > 0.5)):
        mu, _ = fit(D, tr, fam, "y_" + fam)
        cand[key] = {0.5: (1 - np.exp(-mu), tgt.values)}
    mu_h, _ = fit(D, tr, "hg", "y_hg")
    mu_a, _ = fit(D, tr, "ag", "y_ag")
    tot = D.y_hg.values + D.y_ag.values
    cand["go+"] = {1.5: (1 - np.exp(-(mu_h + mu_a)) * (1 + mu_h + mu_a), tot > 1.5)}
    cand["btts+"] = {0: ((1 - np.exp(-mu_h)) * (1 - np.exp(-mu_a)), (D.y_hg.values > 0) & (D.y_ag.values > 0))}
    pH, pD, pA = (D[c].astype(float).values for c in ("pH", "pD", "pA"))
    dc_hit = np.where(pH >= pA, D.res != "A", D.res != "H").astype(float)
    dc_hit[np.isnan(pH)] = np.nan
    cand["dc"] = {0: (np.where(pH >= pA, pH + pD, pA + pD), dc_hit)}
    return cand


MAIN = True
if __name__ == "__main__" and MAIN:
    D = build()
    D = D[D.S != "2021"].reset_index(drop=True)
    tr = D.S.isin(TRAIN).values
    te = ~tr
    cand = candidates(D, tr)
    rows, cal = [], {}
    for key, lines in cand.items():
        P_ = np.concatenate([np.asarray(v[0], float) for v in lines.values()])
        Y_ = np.concatenate([np.asarray(v[1], float) for v in lines.values()])
        T_ = np.concatenate([tr for _ in lines]); E_ = np.concatenate([te for _ in lines])
        ok = ~np.isnan(P_) & ~np.isnan(Y_)
        cal[key] = pav(P_[T_ & ok], Y_[T_ & ok])
        pc = cal_apply(cal[key], P_)
        for lo, hi in BANDS:
            m = E_ & ok & (pc >= lo) & (pc < hi)
            if m.sum() >= 40:
                roi = float(np.mean(Y_[m] * 1.02 / pc[m] - 1))
                rows.append([key, f"{lo:.0%}–{hi:.0%}", int(m.sum()), round(100 * pc[m].mean(), 1), round(100 * Y_[m].mean(), 1),
                             round(1.02 / pc[m].mean(), 2), round(100 * roi, 1)])
    R = pd.DataFrame(rows, columns=["mercado", "faixa", "n", "previsto %", "real %", "odd mín.", "lucro à odd mín. %"])
    print("=== Teste 2025/26–2026/27, por faixa calibrada no treino ===")
    print(R.to_string(index=False))

    # seleção: por jogo, a linha de 64–70% mais provável entre os mercados que aguentam a faixa (lucro > 0 em 64–72%)
    good = sorted(set(R[(R.faixa.isin(["64%–68%", "68%–72%"])) & (R["lucro à odd mín. %"] > 0)].mercado))
    print("\nmercados que aguentam 1,45–1,60 no teste:", good)
    picks = []
    for i in np.where(te)[0]:
        best = None
        for key in good:
            for line, (p, y) in cand[key].items():
                if np.isnan(p[i]) or np.isnan(float(y[i])):
                    continue
                pc = float(cal_apply(cal[key], p[i]))
                if 0.64 <= pc < 0.70 and (best is None or pc > best[0]):
                    best = (pc, key, line, float(y[i]))
        if best:
            picks.append({"dt": D.dt[i], "p": best[0], "mercado": best[1], "linha": best[2], "hit": best[3]})
    K = pd.DataFrame(picks)
    day = K.sort_values("p", ascending=False).groupby("dt").head(2)
    roi = (day.hit * 1.02 / day.p - 1).mean()
    print(f"\nseleção 1,50 (2 por dia, 64–70%): {len(day)} apostas · acerto {100 * day.hit.mean():.1f}% (previsto {100 * day.p.mean():.1f}%)"
          f" · odd mínima média {(1.02 / day.p).mean():.2f} · lucro à odd mínima {100 * roi:+.1f}% por aposta")
    print("   por mercado:", {k: f"{v['size']} · {100 * v['mean']:.0f}%" for k, v in day.groupby("mercado").hit.agg(["size", "mean"]).to_dict("index").items()})


def split_check(D, cand, cal, keys_from="2526", check_in="2627"):
    """Escolhe os mercados numa época de teste e confirma-os na outra (sem escolher e medir nos mesmos jogos)."""
    def band_roi(season, key):
        s = (D.S == season).values
        out = []
        for line, (p, y) in cand[key].items():
            pc = cal_apply(cal[key], np.asarray(p, float)); y = np.asarray(y, float)
            m = s & ~np.isnan(pc) & ~np.isnan(y) & (pc >= 0.64) & (pc < 0.72)
            out += list(y[m] * 1.02 / pc[m] - 1)
        return (float(np.mean(out)) if len(out) >= 60 else None), len(out)
    chosen = []
    for key in cand:
        r, n = band_roi(keys_from, key)
        if r is not None and r > 0.02:
            chosen.append(key)
    print(f"\nescolhidos em {keys_from} (lucro > 2% à odd mínima, 64–72%):", chosen)
    for key in chosen:
        r, n = band_roi(check_in, key)
        print(f"   {key:6s} em {check_in}: {n} apostas · lucro à odd mínima {'—' if r is None else f'{100 * r:+.1f}%'}")
    return chosen


if __name__ == "__main__":
    split_check(D, cand, cal, "2526", "2627")
    split_check(D, cand, cal, "2627", "2526")
