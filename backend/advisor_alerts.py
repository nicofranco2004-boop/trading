"""Alertas del LIBRO del asesor: "avisame si la cartera de cualquiera de mis
clientes sube o baja X% en el día".

Es el equivalente a la alerta de variación % de un usuario común, pero un nivel
más arriba: en vez de mirar un ACTIVO, mira la CARTERA COMPLETA de cada cliente.

Reusa las lecciones del motor de alertas de precio (aprendidas a los golpes):
  • Se compara el valor VIVO contra el último snapshot del cliente (su cierre
    anterior) → el % es "cuánto se movió su cartera hoy".
  • EDGE-TRIGGER por cliente: dispara al cruzar el umbral, no mientras sigue
    del otro lado; se re-arma cuando vuelve dentro de la banda.
  • TOPE de 1 aviso por cliente por día: si oscila alrededor del umbral no
    manda diez mails (el bug de ADBE 16:20/16:50).
  • Solo en horario de mercado: fuera de rueda el % queda congelado y no se
    puede confundir el movimiento de ayer con el de hoy.
  • Nunca dispara sin dato (precio ausente → no se evalúa ese cliente).

Lo evalúa el MISMO cron que las alertas de precio (cada ~10 min) → el asesor no
tiene que dar de alta nada nuevo.
"""
from __future__ import annotations
from money_fmt import fmt_num

import logging
from datetime import datetime, timedelta

from fechas import hoy_art

log = logging.getLogger("advisor_alerts")

HISTORY_DAYS = 3   # el historial es un feed, no un archivo: se limpia solo
# La base más vieja contra la que se evalúa un cliente (cubre un finde largo).
DIAS_MAX_DE_LA_BASE = 4


def _today_art() -> str:
    """Hoy en Argentina. Las alertas EXCLUYEN hoy a propósito (la base tiene que
    ser el cierre anterior, no la foto intradía) — y esa exclusión sólo cae en el
    lugar correcto porque desde F3 el cron sella con esta misma fecha."""
    return hoy_art()


def get_config(conn, uid: int) -> dict:
    row = conn.execute(
        "SELECT a.up_pct, a.down_pct, a.channel, a.active, "
        "       CASE WHEN g.id IS NULL THEN NULL ELSE a.group_id END group_id "
        "FROM advisor_alerts a LEFT JOIN advisor_groups g "
        "  ON g.id = a.group_id AND g.advisor_uid = a.advisor_uid "
        "WHERE a.advisor_uid=?", (uid,)).fetchone()
    if not row:
        return {"up_pct": None, "down_pct": None, "channel": "both",
                "active": False, "group_id": None}
    return {"up_pct": row["up_pct"], "down_pct": row["down_pct"],
            "channel": row["channel"] or "both", "active": bool(row["active"]),
            "group_id": row["group_id"]}


def set_config(conn, uid: int, up_pct=None, down_pct=None, channel=None, active=None,
               group_id="__keep__"):
    conn.execute("INSERT OR IGNORE INTO advisor_alerts (advisor_uid) VALUES (?)", (uid,))
    sets, params = [], []
    if up_pct is not None:
        sets.append("up_pct=?"); params.append(up_pct or None)
    if down_pct is not None:
        sets.append("down_pct=?"); params.append(down_pct or None)
    if channel is not None:
        sets.append("channel=?"); params.append(channel)
    if group_id != "__keep__":
        # None = todo el libro. Re-armamos SOLO si el alcance cambió de verdad:
        # el front manda el campo en cada guardado (tocar el canal no debería
        # resetear el estado de nadie).
        prev = conn.execute("SELECT group_id FROM advisor_alerts WHERE advisor_uid=?",
                            (uid,)).fetchone()
        sets.append("group_id=?"); params.append(group_id)
        if (prev["group_id"] if prev else None) != group_id:
            conn.execute("UPDATE advisor_alert_state SET armed=1 WHERE advisor_uid=?", (uid,))
    if active is not None:
        sets.append("active=?"); params.append(1 if active else 0)
        # Prender de nuevo re-arma a todos: el movimiento que ya pasó no
        # dispara retroactivamente (misma regla que las alertas de precio).
        if active:
            conn.execute("UPDATE advisor_alert_state SET armed=1 WHERE advisor_uid=?", (uid,))
    if sets:
        sets.append("updated_at=datetime('now')")
        params.append(uid)
        conn.execute(f"UPDATE advisor_alerts SET {', '.join(sets)} WHERE advisor_uid=?", params)


def history(conn, uid: int, limit: int = 30) -> list:
    purge_old(conn)
    rows = conn.execute(
        """SELECT id, client_uid, kind, message, pct, fired_at,
                  delivered_push, delivered_email, seen
           FROM advisor_alert_events WHERE advisor_uid=?
           ORDER BY fired_at DESC LIMIT ?""", (uid, limit)).fetchall()
    return [dict(r) for r in rows]


def purge_old(conn, days: int = HISTORY_DAYS):
    """El historial se renueva solo: lo más viejo que `days` se borra."""
    try:
        conn.execute("DELETE FROM advisor_alert_events WHERE fired_at < ?",
                     ((datetime.utcnow() - timedelta(days=days)).isoformat(),))
    except Exception:
        pass


def _side(pct, up_pct, down_pct):
    """'up' | 'down' | None — umbrales asimétricos, cualquiera puede ser None."""
    if pct is None:
        return None
    if up_pct is not None and pct >= abs(up_pct):
        return "up"
    if down_pct is not None and pct <= -abs(down_pct):
        return "down"
    return None


def _sym_state(conn, uid: int, cid: int):
    r = conn.execute(
        "SELECT armed, last_fired_date FROM advisor_alert_state WHERE advisor_uid=? AND client_uid=?",
        (uid, cid)).fetchone()
    return (1, None) if not r else (int(r["armed"]), r["last_fired_date"])


def _set_state(conn, uid: int, cid: int, armed: int, fired_date=None):
    conn.execute(
        "INSERT INTO advisor_alert_state (advisor_uid, client_uid, armed, last_fired_date) "
        "VALUES (?,?,?,?) ON CONFLICT(advisor_uid, client_uid) DO UPDATE SET "
        "armed=excluded.armed, last_fired_date=COALESCE(excluded.last_fired_date, advisor_alert_state.last_fired_date)",
        (uid, cid, armed, fired_date))


def _titular(items) -> str:
    """El asunto de una tanda. Nombra las dos carteras que más se movieron en
    vez de contarlas: para el asesor los nombres SON la información.
    `items` llega ordenado de mayor a menor movimiento."""
    if len(items) == 1:
        return items[0]["msg"]
    verbo = lambda it: "subió" if it["pct"] >= 0 else "cayó"
    a = f"La cartera de {items[0]['label']} {verbo(items[0])} {fmt_num(abs(items[0]['pct']), 1)}%"
    b = f"la de {items[1]['label']} {verbo(items[1])} {fmt_num(abs(items[1]['pct']), 1)}%"
    cuando = _cuando(items)
    if len(items) == 2:
        return f"{a} y {b} {cuando}"
    return f"{a}, {b} y {len(items) - 2} más {cuando}"


def _cuando(items) -> str:
    """El rótulo de una tanda: el del tramo MÁS LARGO. Si una de las carteras se
    mide contra un cierre de hace 3 días, la tanda no es "de hoy"."""
    return max(items, key=lambda it: it.get("dias") or 1).get("rotulo") or "hoy"


def _deliver(conn, uid: int, channel: str, title: str, items) -> tuple:
    """Un push y un mail por asesor y por corrida, con TODAS las carteras que se
    movieron.

    Antes salía un envío por cliente: un asesor con cinco clientes en un día de
    −3% recibía cinco mails en el mismo minuto. Es el mismo arreglo que el motor
    de alertas de precio (`alerts_engine._deliver`) — ahí eran cuatro mails por
    cuatro CEDEARs. Con un solo cliente el mail es idéntico al de siempre."""
    items = sorted(items, key=lambda it: abs(it.get("pct") or 0), reverse=True)
    body = _titular(items)
    if len(items) == 1:
        detail = items[0]["detail"] or items[0]["msg"]
        lines = None
    else:
        detail = f"se movieron {len(items)} carteras de tu libro {_cuando(items)}:"
        lines = [it["line"] for it in items]
    # Por la misma puerta que todos los avisos (`alerts_engine.enviar`): lo que
    # no sale deja un renglón con la persona y el motivo (re-test B, 29/10).
    from alerts_engine import enviar
    return enviar(
        conn, uid, "del libro del asesor",
        push=({"title": title, "body": body, "url": "/alertas", "tag": "advisor-alert"}
              if channel in ("push", "both") else None),
        mail=({"heading": body, "detail": detail, "lines": lines, "cta_path": "/clientes"}
              if channel in ("email", "both") else None))


def evaluate(conn, market_open: bool, only_uid: int = None) -> dict:
    """Evalúa las alertas de todos los asesores que las tengan activas.
    Idempotente y barato: si nadie las configuró, sale al instante."""
    # El JOIN al tier es la diferencia entre "avisa mientras pagás" y "avisa
    # para siempre": sin él, un asesor con el plan vencido seguía recibiendo
    # los nombres y los movimientos de sus ex-clientes sin poder apagarlo
    # (la UI ya no le muestra el switch). Mismo criterio que advisor_brief.
    q = ("SELECT a.advisor_uid, a.up_pct, a.down_pct, a.channel, a.group_id "
         "FROM advisor_alerts a "
         "JOIN users u ON u.id = a.advisor_uid "
         "WHERE a.active=1 AND (a.up_pct IS NOT NULL OR a.down_pct IS NOT NULL) "
         "AND u.tier='advisor' AND COALESCE(u.managed_by,0)=0")
    params: tuple = ()
    if only_uid is not None:
        q += " AND a.advisor_uid=?"
        params = (only_uid,)
    cfgs = conn.execute(q, params).fetchall()
    if not cfgs:
        return {"advisors": 0, "fired": 0}

    purge_old(conn)
    conn.commit()   # cerrar la transacción de escritura ANTES de tocar la red
    if not market_open:
        # Fuera de rueda el % del día está congelado — evaluar sería re-disparar
        # el movimiento de ayer (la lección del motor de precios).
        return {"advisors": len(cfgs), "fired": 0, "skipped": "mercado cerrado"}

    today = _today_art()
    price_cache: dict = {}
    fired = 0
    for cfg in cfgs:
        uid = cfg["advisor_uid"]
        try:
            links = conn.execute(
                """SELECT ac.client_uid, ac.label, ac.phone, u.name
                   FROM advisor_clients ac JOIN users u ON u.id = ac.client_uid
                   WHERE ac.advisor_uid=? AND ac.status='active'""", (uid,)).fetchall()
            if not links:
                continue
            labels = {r["client_uid"]: (r["label"] or r["name"] or f"Cliente {r['client_uid']}")
                      for r in links}
            # Alcance: todo el libro, o sólo los clientes del grupo elegido.
            # El grupo es una REGLA, así que se re-evalúa en cada corrida: si
            # hoy ya no cumple, hoy no genera aviso. Grupo borrado → sin avisos
            # (no caemos a "todo el libro", que sería avisar de más en silencio).
            gid = cfg["group_id"] if "group_id" in cfg.keys() else None
            if gid:
                import advisor_groups as ag
                g = ag.get_group(conn, uid, gid)
                if not g:
                    continue
                members = {c["client_uid"] for c in ag.evaluate(conn, uid, g["rules"], g["excluded"])}
                # Al que queda AFUERA hay que re-armarlo igual. Si no, uno que
                # ya disparó y después dejó de cumplir la regla se quedaba con
                # armed=0 para siempre: el día que volvía al grupo —justo
                # cuando el asesor lo quiere mirar— no avisaba nunca más.
                # (Al que ya disparó HOY no: sigue valiendo 1 aviso por día.)
                _out = [k for k in labels if k not in members]
                if _out:
                    _oph = ",".join("?" * len(_out))
                    conn.execute(
                        "UPDATE advisor_alert_state SET armed=1 WHERE advisor_uid=? "
                        "AND COALESCE(last_fired_date,'') <> ? "
                        f"AND client_uid IN ({_oph})",
                        (uid, today, *_out))
                labels = {k: v for k, v in labels.items() if k in members}
                if not labels:
                    continue
            ids = list(labels)

            import advisor_brief
            # El re-armado de los que quedaron afuera del grupo (arriba) deja
            # una escritura abierta, y lo que sigue sale a internet a buscar
            # precios: se cierra antes.
            conn.commit()
            live = advisor_brief.live_book_values(conn, ids, price_cache)
            # live_book_values PERSISTE los precios que trajo → deja abierta una
            # transacción de escritura. Se cierra ACÁ: lo que sigue hace red
            # (push + email) y con el lock tomado toda la app come
            # 'database is locked' cada 10 minutos.
            conn.commit()
            if not live:
                continue
            import main

            pendientes: list = []
            for cid, now_v in live.items():
                # ⚠️ EL % ES `main.movimiento_del_dia`, la misma cuenta que el mail de
                # cierre, Reportes y el resumen de la cartera del inversor. Hasta el
                # 2026-12-03 esto era una copia de la consulta del mail, SIN la cota de
                # cordura (`twr.leg_dudoso`): un precio roto —un valor que salta ×5
                # sin un aporte que lo explique— le mandaba al asesor «la cartera de
                # Juan subió 400 % hoy». Ahí adentro viven también la base (el último
                # cierre MEDIDO antes de hoy: la foto de media rueda que escribe la
                # app al abrirla haría que el % se compare contra sí mismo y la
                # alerta no dispare nunca) y el descuento de lo que entró o salió.
                d = main.movimiento_del_dia(conn, cid, now_v)
                if not d:
                    continue
                # Política de ESTA alerta, encima del número compartido: la base
                # tiene que ser un cierre RECIENTE. Sin cota, un cliente con el cron
                # frenado (o recién importado) se comparaba contra semanas atrás y
                # el "% del día" era un invento (audit). 4 días cubre un finde largo.
                # El mail de cierre no descarta: rotula y separa.
                if (d.get("dias") or 99) > DIAS_MAX_DE_LA_BASE:
                    continue          # base vieja → este cliente no se evalúa
                pct = float(d["pct"])
                base_fecha = str(d["prev_date"])[:10]
                side = _side(pct, cfg["up_pct"], cfg["down_pct"])
                armed, last_date = _sym_state(conn, uid, cid)
                fired_today = (last_date == today)

                if not side:
                    if not armed and not fired_today:
                        _set_state(conn, uid, cid, 1)      # volvió a la banda → re-arma
                    continue
                if not armed or fired_today:
                    continue

                verbo = "subió" if side == "up" else "cayó"
                # ⚠️ "HOY" SÓLO SI LA BASE ES EL CIERRE DE AYER. La base puede tener
                # hasta 4 días (`_floor`, arriba) y el aviso decía igual "subió 6%
                # hoy" y "desde el cierre de ayer": varios días de mercado contados
                # como uno. El rótulo sale de `advisor_brief.tramo`, el mismo que
                # usa el mail de cierre — una sola forma de decir de cuándo es.
                _t = advisor_brief.tramo(base_fecha, today)
                msg = f"La cartera de {labels.get(cid)} {verbo} {fmt_num(abs(pct), 1)}% {_t['rotulo']}"
                # El cuerpo del mail lleva los números, no "entrá a Rendi para
                # verlos": el valor de hoy y el movimiento, que ya los tenemos
                # acá. Mismo criterio que alerts_engine._email_detail.
                from money_fmt import fmt_money
                _val = fmt_money(now_v, "USD", decimals=0)
                detail = (f"La cartera de {labels.get(cid)} {verbo} "
                          f"{fmt_num(abs(pct), 1)}% {_t['desde']} y hoy vale "
                          f"{_val}. El movimiento es del mercado: los depósitos "
                          f"y retiros {'del día' if _t['dias'] == 1 else 'de esos días'}"
                          f" ya están descontados.")
                # Sellar el estado y el evento ANTES de mandar: el envío son dos
                # llamadas HTTP y no puede correr con el write-lock tomado. Si el
                # push/email falla, el aviso igual queda registrado UNA vez —
                # mejor eso que mandarlo dos veces o trabar la app entera.
                _set_state(conn, uid, cid, 0, today)
                _ev = conn.execute(
                    """INSERT INTO advisor_alert_events
                       (advisor_uid, client_uid, kind, message, pct, fired_at,
                        delivered_push, delivered_email)
                       VALUES (?,?,'client_move',?,?,?,0,0)""",
                    (uid, cid, msg, round(pct, 2), datetime.utcnow().isoformat()))
                _evid = _ev.lastrowid
                conn.commit()
                # No se entrega acá: se acumula y sale UN envío por asesor
                # cuando termina de recorrerse el libro. Ver `_deliver`.
                pendientes.append({
                    "msg": msg, "detail": detail, "event_id": _evid,
                    "label": labels.get(cid), "pct": pct,
                    "dias": _t["dias"], "rotulo": _t["rotulo"],
                    "line": (f"{labels.get(cid)}: {verbo} {fmt_num(abs(pct), 1)}% "
                             + ("" if _t["dias"] == 1 else f"{_t['rotulo']} ")
                             + f"y hoy vale {_val}"),
                })
                fired += 1
            if pendientes:
                # Un re-armado (`_set_state(..., 1)` de un cliente que volvió a
                # la banda) queda sin confirmar: cerrarlo antes de la entrega,
                # que es red y cuyo mail además espera su turno en
                # `emails._send` — con el lock tomado, la app entera espera.
                conn.commit()
                p_ok, e_ok = _deliver(conn, uid, cfg["channel"] or "both",
                                      "Rendi · Movimiento en tu libro", pendientes)
                conn.executemany(
                    "UPDATE advisor_alert_events SET delivered_push=?, "
                    "delivered_email=? WHERE id=?",
                    [(1 if p_ok else 0, 1 if e_ok else 0, it["event_id"])
                     for it in pendientes])
                conn.commit()
        except Exception as ex:
            log.error("advisor alerts uid=%s falló: %s: %s", uid, type(ex).__name__, ex, exc_info=True)
            # En Postgres un error de base deja la transacción abortada y el
            # asesor SIGUIENTE reventaba en su primera consulta: nadie después de
            # él recibía avisos (auditoría C1, la misma forma). Sin punto de
            # guardado porque el cuerpo confirma solo (`live_book_values`). Lo
            # que se pierde: re-armados sin confirmar, que la pasada siguiente
            # vuelve a calcular; los avisos se confirman de a uno al dispararse.
            conn.rollback()
    conn.commit()
    return {"advisors": len(cfgs), "fired": fired}
