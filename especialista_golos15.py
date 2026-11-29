"""Mais de 1,5 golos no jogo (go+1.5) antes do jogo, com os modelos de golos da app (hg + ag de app/data/modelos.json).

1. Teste: calibração aprendida em 2021/22–2024/25 e medida em 2025/26–2026/27, por faixa (previsto, real e lucro
   por aposta se entrasses à odd mínima 1,02/prob.).
2. Se o teste passar (real >= previsto - 1 ponto em todas as faixas com >= 100 apostas), acrescenta a
   app/data/modelos.json só a calibração "go+" (todas as épocas, as recentes a contar a dobrar, como em
   especialista_v2.py) e as faixas do teste. Não mexe em mais nada do ficheiro.
Uso: python3 especialista_golos15.py [--exportar]
"""
import json, math, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "app"))
from especialista_v2 import TRAIN, build, pav, cal_apply  # noqa: E402
from features import predict_mu  # noqa: E402

PATH = os.path.join(HERE, "app", "data", "modelos.json")
BANDS = ((0.64, 0.68), (0.68, 0.72), (0.72, 0.76), (0.76, 0.80), (0.80, 0.84), (0.84, 0.90))


def p_over15(lam):
    return 1 - math.exp(-lam) * (1 + lam)


if __name__ == "__main__":
    modelos = json.load(open(PATH))
    M = modelos["models"]
    D = build()
    D = D[D.S != "2021"].reset_index(drop=True)
    tr = D.S.isin(TRAIN).values
    te = ~tr
    lam = np.array([predict_mu(M["hg"], r) + predict_mu(M["ag"], r) for r in D.to_dict("records")])
    p = np.array([p_over15(x) for x in lam])
    y = ((D.y_hg + D.y_ag) > 1.5).astype(float).values
    cal_tr = pav(p[tr], y[tr])
    pc = cal_apply(cal_tr, p)
    print(f"{len(D)} jogos · treino {tr.sum()} · teste {te.sum()} · golos esperados médios {lam.mean():.2f}")
    print("faixa      n   previsto  real   odd mín.  lucro à odd mín.")
    ok, faixas = True, {}
    for lo, hi in BANDS:
        m = te & (pc >= lo) & (pc < hi)
        if m.sum() < 40:
            continue
        roi = float(np.mean(y[m] * 1.02 / pc[m] - 1))
        print(f"{lo:.0%}–{hi:.0%} {m.sum():5d}   {100 * pc[m].mean():5.1f}%  {100 * y[m].mean():5.1f}%   {1.02 / pc[m].mean():.2f}     {100 * roi:+.1f}%")
        if m.sum() >= 100 and y[m].mean() < pc[m].mean() - 0.01:
            ok = False
        if lo >= 0.70:
            faixas[f"{lo:.2f}"] = {"n": int(m.sum()), "acerto": round(float(y[m].mean()), 3)}
    print("teste:", "PASSOU" if ok else "FALHOU")
    if "--exportar" in sys.argv:
        if not ok:
            sys.exit("não exporto: o teste falhou")
        w = np.where(D.S.isin({"2526", "2627"}), 2.0, 1.0)
        modelos["cal"]["go+"] = [(round(a, 4), round(b, 4)) for a, b in pav(p, y, w)]
        modelos["faixas"]["go+"] = faixas
        json.dump(modelos, open(PATH, "w"), indent=1)
        print("calibração go+ acrescentada a app/data/modelos.json")
