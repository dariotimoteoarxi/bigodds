"""No fim de cada execução, marca a seguinte (o horário automático do GitHub não está a disparar neste repositório).

Próxima marca de 5 minutos: às :00 e :30 a análise completa; entre as 10 e as 22 h (UTC) o ao vivo; fora dessas horas,
«cripto»: o Bigodds não corre, só os avisos e os robôs da Crypto Mentor (a 18/12/2026 chegavam com meia hora de atraso). Só a execução mais recente continua a cadeia: se houver uma criada depois desta ainda por acabar, esta
não marca nada (assim nunca há duas cadeias e, ao contrário de antes, duas execuções nunca se travam uma à outra).
Usa a chave interna do GitHub Actions (GH_TOKEN), que pode lançar workflow_dispatch.
"""
import json, os, subprocess, sys, time
from datetime import datetime, timedelta, timezone

REPO = os.environ["GITHUB_REPOSITORY"]
ME = os.environ.get("GITHUB_RUN_ID", "")


def next_slot(now):
    t = (now + timedelta(minutes=1)).replace(second=0, microsecond=0)
    t += timedelta(minutes=(5 - t.minute % 5) % 5)
    return t, "completo" if t.minute % 30 == 0 else "aovivo" if 10 <= t.hour <= 22 else "cripto"


def newer_running(runs, me):
    """Há uma execução criada depois desta e ainda por acabar? Então é ela que continua a cadeia."""
    mine = next((r["createdAt"] for r in runs if str(r["databaseId"]) == me), "")
    return any(str(r["databaseId"]) != me and r["status"] != "completed" and r["createdAt"] > mine for r in runs)


def gh(*args, tries=3, pause=5):
    """O GitHub falha de vez em quando (18/12/2026: uma falha destas parou a cadeia 20 min). Tenta de novo antes de desistir."""
    for i in range(tries):
        r = subprocess.run(["gh", *args], capture_output=True, text=True)
        if r.returncode == 0:
            return r.stdout
        time.sleep(pause * (i + 1))
    raise subprocess.CalledProcessError(r.returncode, r.args, r.stdout, r.stderr)


def others_waiting():
    try:
        out = gh("run", "list", "-R", REPO, "--workflow", "bigodds.yml", "-L", "15", "--json", "status,databaseId,createdAt")
    except subprocess.CalledProcessError as e:  # sem resposta, mais vale arriscar uma execução a dobrar do que parar a cadeia
        print("não consegui ver as outras execuções:", (e.stderr or "").strip()[:200])
        return False
    return newer_running(json.loads(out), ME)


def _self_test():
    t, m = next_slot(datetime(2026, 10, 18, 20, 41, tzinfo=timezone.utc))
    assert (t.minute, m) == (45, "aovivo"), (t, m)
    t, m = next_slot(datetime(2026, 10, 18, 20, 57, tzinfo=timezone.utc))
    assert (t.hour, t.minute, m) == (21, 0, "completo")
    t, m = next_slot(datetime(2026, 10, 19, 2, 3, tzinfo=timezone.utc))  # fora das horas dos jogos: só a Crypto Mentor
    assert (t.hour, t.minute, m) == (2, 5, "cripto")
    t, m = next_slot(datetime(2026, 10, 19, 2, 26, tzinfo=timezone.utc))
    assert (t.hour, t.minute, m) == (2, 30, "completo")
    # 19/10: a reserva das 15:32 e a cadeia travaram-se uma à outra; agora só a mais recente decide
    runs = [{"databaseId": 2, "status": "in_progress", "createdAt": "2026-10-19T15:35:02Z"},
            {"databaseId": 1, "status": "in_progress", "createdAt": "2026-10-19T15:32:15Z"}]
    assert newer_running(runs, "1") and not newer_running(runs, "2")
    assert not newer_running([{"databaseId": 3, "status": "completed", "createdAt": "2026-10-19T16:00:00Z"}] + runs, "2")
    try:  # um comando que falha é tentado outra vez e só depois desiste
        gh("api", "/isto-nao-existe", tries=2, pause=0)
        raise AssertionError("devia ter falhado")
    except subprocess.CalledProcessError:
        pass


if __name__ == "__main__":
    if "--teste" in sys.argv:
        _self_test()
        print("ok")
        sys.exit()
    if others_waiting():
        print("já há outra execução marcada: não duplico a cadeia")
        sys.exit()
    when, mode = next_slot(datetime.now(timezone.utc))
    wait = max(0, (when - datetime.now(timezone.utc)).total_seconds())
    print(f"próxima: {mode} às {when:%H:%M} UTC (daqui a {wait / 60:.0f} min)")
    time.sleep(wait)
    if others_waiting():  # alguém lançou entretanto (à mão ou o horário de reserva)
        print("entretanto apareceu outra execução: não duplico a cadeia")
        sys.exit()
    gh("workflow", "run", "bigodds.yml", "-R", REPO, "-f", f"modo={mode}")
