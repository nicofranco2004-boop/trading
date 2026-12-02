"""Repara los imports YA confirmados donde las cauciones entraron sueltas.

QUÉ ARREGLA
───────────
Una caución colocadora llega en el Excel del broker como dos boletos del mismo
día: sale el capital (APCOLCON) y vuelve capital + interés (APCOLFUT). Hasta el
arreglo de `importing/cauciones.py`, Balanz Movimientos y el lector genérico las
guardaban como RETIRO + DEPÓSITO: la caja cerraba, pero el interés quedaba como
CAPITAL APORTADO en vez de GANANCIA. inviu las guardaba como COMISIÓN + INTERÉS:
la comisión no entra en la ganancia realizada (el recálculo sólo cuenta
operaciones) pero el interés sí, así que la ganancia REALIZADA quedaba inflada por
todo el capital caucionado. El arreglo corrige los imports NUEVOS. Esto corrige
los que ya estaban.

CÓMO (por lote, en UNA transacción)
───────────────────────────────────
  1. Vuelve a leer las filas crudas del lote (`import_raw_rows`) y les pasa
     `cauciones.planear`, la MISMA regla del importador: junta las mismas patas
     en las mismas filas netas que dejaría volver a subir el archivo hoy.
  2. Apaga las patas (`excluded_at`, el mismo apagado que usa borrar un
     movimiento importado) y suelta lo que habían creado (la operación «Interés»
     inflada de inviu y los enlaces).
  3. Agrega la fila neta: una fila cruda nueva marcada con
     `cauciones.MARCA_REPARACION` y su fila interpretada, con la MISMA huella del
     anti-duplicados que calcula un import nuevo, y la aplica con las mismas
     funciones del confirm (`_persist_dividend_or_interest` / `_persist_cash_out`).
  4. LA CAJA NO SE TOCA: lo que movían las patas y lo que mueve la fila neta es
     lo mismo, cuenta por cuenta. Se verifica, y si no da igual al centavo el lote
     no se toca.
  5. La misma cascada que borrar un movimiento importado
     (`main._cascade_after_movement_delete`): rearma la contabilidad mensual desde
     las fuentes, corrige el capital aportado de las fotos diarias que ya tenían
     el interés como aporte (sin tocar lo que valía la cartera ese día) y rehace
     las de fin de mes.

POR QUÉ ASÍ Y NO REVIRTIENDO EL LOTE Y VOLVIÉNDOLO A APLICAR
─────────────────────────────────────────────────────────────
Revertir (`revert_batch`) borra las fotos REALES desde la fecha del lote (no se
pueden rehacer: eran mediciones a mercado), recrea posiciones y operaciones con
ids nuevos, choca con los pases entre brokers y las ventas posteriores, resucita
las filas que la persona borró, y re-aplicar con el código de hoy cambiaría
también todo lo demás que se arregló desde ese import. Esto toca sólo las patas
de las cauciones.

IDEMPOTENTE: una caución reparada tiene sus patas apagadas y su fila marcada; la
segunda corrida la reconoce y no hace nada.

QUÉ NO TOCA (y lo cuenta): cauciones a las que les falta una pata en el archivo,
patas que la persona ya borró, patas que nunca entraron (repetidas de otro lote).

Uso (desde backend/)
────────────────────
    python3 scripts/reparar_cauciones.py --supabase          # sólo mirar, PRODUCCIÓN en sólo lectura (totales)
    python3 scripts/reparar_cauciones.py --supabase --por-cliente   # ídem, una línea por cuenta (pedir permiso antes)
    python3 scripts/reparar_cauciones.py                     # sólo mirar, la base local (DB_PATH / DATABASE_URL)
    python3 scripts/reparar_cauciones.py --uid 1390 --aplicar   # repara esa cuenta
    python3 scripts/reparar_cauciones.py --aplicar           # repara todas

⚠️ `--aplicar` NO antes de publicar el arreglo del importador (`importing/
cauciones.py`): sin él, el próximo Excel que suba la persona vuelve a traer las
patas sueltas. Re-subir un Excel superpuesto ANTES de reparar no duplica: el
importador no netea un día que ya está con patas sueltas (`en_la_base`).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Dict, List, Optional

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

from importing import cauciones as _cauciones  # noqa: E402
from importing import persister as _persister  # noqa: E402
from importing import pipeline as _pipeline  # noqa: E402
from importing.schema import RawRow  # noqa: E402
from fx import fx_version_lectura, FX_V2  # noqa: E402

# Qué hizo cada pata con la caja, por su tipo (el mismo criterio que el reverso de
# `_delete_one_movement` y `revert_batch`).
_ENTRA = {"DEPOSIT", "INTEREST", "DIVIDEND"}
_SALE = {"WITHDRAW", "FEE", "IMPUESTO"}
_TOL = 0.01


@dataclass
class Pata:
    raw_id: int          # import_raw_rows.id
    tx_id: int           # import_normalized_tx.id
    fecha: str
    broker: str          # donde vive su plata (ya ruteada a «· USD» si es en dólares)
    op: str
    moneda: str
    monto: float         # con signo: + entró plata a la caja, − salió
    usd: Optional[float]  # gross_amount_usd con el mismo signo (None si no lo tiene)
    viva: bool
    # La ganancia realizada que hoy cuenta esta pata: el pnl de las operaciones que
    # creó (sólo las que entraron como INTERÉS/DIVIDENDO, inviu). Es lo que se borra.
    ganancia_usd: float = 0.0


@dataclass
class Neta:
    fila: RawRow         # lo que guardaría un import nuevo
    patas: List[Pata]    # las patas de esta moneda que reemplaza
    tx: object = None    # NormalizedTx lista para guardar (broker y dólar de las patas)
    huella: str = ""     # la del anti-duplicados, como la calcula la vista previa
    # La ganancia realizada que va a anotar, con la MISMA función que el persister
    # (`persister.dolares_de_un_cobro`): en un broker en pesos, el dólar de las
    # patas, el mismo con que salen del capital aportado. (Caso uid 1390: con el
    # dólar de la config, el informe anticipaba US$ 419,76 y la app anotó 460,22.)
    ganancia_usd: float = 0.0


@dataclass
class Grupo:
    fecha: str
    patas: List[Pata]
    netas: List[Neta] = field(default_factory=list)
    # a_reparar | reparada | fuera_del_lote | pata_borrada | cuenta_en_dolares | rara
    estado: str = "a_reparar"
    detalle: str = ""
    en_otro_lote: bool = False   # alguna pata está viva TAMBIÉN en otro lote


@dataclass
class PlanLote:
    uid: int
    batch_id: str
    formato: str
    confirmado: str
    grupos: List[Grupo]
    sin_netear: int      # cauciones que la regla deja como vinieron (le falta una pata…)

    def a_reparar(self) -> List[Grupo]:
        return [g for g in self.grupos if g.estado == "a_reparar"]


# ─── Encontrar los lotes ─────────────────────────────────────────────────────

def lotes_con_cauciones(conn, uid: Optional[int]) -> List[tuple]:
    """(uid, batch_id) de los imports CONFIRMADOS con alguna fila de caución.
    `uid` = None quiere decir TODAS las cuentas, y se pasa a propósito: sin
    default, olvidarlo da error en vez de cambiar a quién se repara.
    El filtro por texto es sólo para no leer todos los lotes: quien decide qué es
    una caución es `cauciones.planear`."""
    sql = ("SELECT DISTINCT b.user_id AS uid, b.id AS bid, b.confirmed_at AS c "
           "  FROM import_raw_rows r JOIN import_batches b ON b.id = r.batch_id "
           " WHERE b.status = 'confirmed' "
           "   AND (UPPER(r.raw_json) LIKE '%APCOL%' OR UPPER(r.raw_json) LIKE '%APTOM%')")
    args: list = []
    if uid is not None:
        sql += " AND b.user_id = ?"
        args.append(uid)
    filas = conn.execute(sql, args).fetchall()
    return [(int(f["uid"]), f["bid"]) for f in sorted(
        filas, key=lambda f: (int(f["uid"]), str(f["c"] or ""), f["bid"]))]


# ─── Planear un lote (sólo lee) ──────────────────────────────────────────────

def _firmado(op: str, monto) -> Optional[float]:
    m = abs(float(monto or 0))
    if op in _ENTRA:
        return m
    if op in _SALE:
        return -m
    return None


def planear_lote(conn, uid: int, batch_id: str) -> Optional[PlanLote]:
    """Qué cauciones de este lote se reparan y cómo. No escribe nada."""
    b = conn.execute(
        "SELECT id, status, parser_format, confirmed_at FROM import_batches "
        "WHERE id=? AND user_id=?", (batch_id, uid)).fetchone()
    if not b or b["status"] != "confirmed":
        return None

    # Las filas crudas en el orden en que las guardó la vista previa (por id): es
    # el orden que vio `netear`, y decide en el lugar de qué pata va cada fila neta.
    crudas: List[RawRow] = []
    ids: List[int] = []
    ya_reparadas: set = set()      # raw ids de patas que una corrida anterior ya reemplazó
    for r in conn.execute(
            "SELECT id, row_index, raw_json FROM import_raw_rows WHERE batch_id=? ORDER BY id",
            (batch_id,)).fetchall():
        try:
            d = json.loads(r["raw_json"] or "{}")
        except (TypeError, ValueError):
            continue
        if not isinstance(d, dict) or d.get("_synthetic_seed") or int(r["row_index"]) < 0:
            continue
        if _cauciones.MARCA_REPARACION in d:
            ya_reparadas.update((d[_cauciones.MARCA_REPARACION] or {}).get("patas") or [])
            continue
        crudas.append(RawRow(row_index=int(r["row_index"]), data=d))
        ids.append(int(r["id"]))

    plan = _cauciones.planear(crudas)
    sin_netear = sum(1 for c in plan if c.motivo)
    raw_ids = sorted({ids[i] for c in plan if not c.motivo for i in c.patas})

    # Las filas interpretadas de esas patas (todas, también las apagadas).
    interpretadas: Dict[int, list] = defaultdict(list)
    for k in range(0, len(raw_ids), 500):
        tanda = raw_ids[k:k + 500]
        for t in conn.execute(
                f"""SELECT id, raw_row_id, date, broker, operation_type, gross_amount,
                           gross_amount_usd, currency, excluded_at
                      FROM import_normalized_tx
                     WHERE batch_id=? AND raw_row_id IN ({",".join("?" * len(tanda))})""",
                (batch_id, *tanda)).fetchall():
            interpretadas[int(t["raw_row_id"])].append(t)

    # Lo que las patas ya anotaron como ganancia (las operaciones que se borran).
    ganancia_por_raw: Dict[int, float] = defaultdict(float)
    for k in range(0, len(raw_ids), 500):
        tanda = raw_ids[k:k + 500]
        for t in conn.execute(
                f"""SELECT l.raw_row_id, o.pnl_usd
                      FROM import_op_links l JOIN operations o ON o.id = l.operation_id
                     WHERE l.batch_id=? AND o.user_id=?
                       AND l.raw_row_id IN ({",".join("?" * len(tanda))})""",
                (batch_id, uid, *tanda)).fetchall():
            ganancia_por_raw[int(t["raw_row_id"])] += float(t["pnl_usd"] or 0)
    moneda_de_broker: Dict[str, str] = {}

    def _moneda_broker(nombre: str) -> str:
        if nombre not in moneda_de_broker:
            r = conn.execute("SELECT currency FROM brokers WHERE user_id=? AND name=?",
                             (uid, nombre)).fetchone()
            moneda_de_broker[nombre] = ((r["currency"] if r else "") or "").upper()
        return moneda_de_broker[nombre]

    tc_vivo = hist = None
    grupos: List[Grupo] = []
    for c in plan:
        if c.motivo:
            continue
        por_pata = [interpretadas.get(ids[i], []) for i in c.patas]
        if all(len(x) == 0 for x in por_pata):
            # Nunca entró: el confirm la salteó por repetida de otro lote (o la
            # persona la destildó). La caución vive en ese otro lote.
            grupos.append(Grupo("", [], estado="fuera_del_lote"))
            continue
        if any(len(x) != 1 for x in por_pata):
            grupos.append(Grupo("", [], estado="rara",
                                detalle="una pata sin fila interpretada, o con más de una"))
            continue
        patas: Dict[int, Pata] = {}
        for i, (t,) in zip(c.patas, por_pata):
            op = (t["operation_type"] or "").upper()
            s = _firmado(op, t["gross_amount"])
            su = _firmado(op, t["gross_amount_usd"]) if t["gross_amount_usd"] is not None else None
            patas[i] = Pata(raw_id=ids[i], tx_id=int(t["id"]), fecha=str(t["date"])[:10],
                            broker=t["broker"] or "", op=op,
                            moneda=(t["currency"] or "").upper(),
                            monto=s if s is not None else 0.0, usd=su,
                            viva=t["excluded_at"] is None,
                            ganancia_usd=ganancia_por_raw.get(ids[i], 0.0))
        g = Grupo(min(p.fecha for p in patas.values()), list(patas.values()))
        grupos.append(g)
        if all(p.raw_id in ya_reparadas and not p.viva for p in g.patas):
            g.estado = "reparada"
            continue
        if any(not p.viva for p in g.patas):
            g.estado, g.detalle = "pata_borrada", "la persona ya borró alguna pata"
            continue
        if any(_firmado(p.op, 1) is None for p in g.patas):
            g.estado, g.detalle = "rara", "una pata con un tipo que no mueve caja"
            continue
        for fila, idx in c.filas:
            ps = [patas[i] for i in idx]
            neta = Neta(fila=fila, patas=ps)
            if len({p.broker for p in ps}) != 1:
                g.estado, g.detalle = "rara", "las patas de una moneda en cuentas distintas"
                break
            txs, errs = _pipeline.interpretar_filas(conn, uid, [fila])
            if errs or len(txs) != 1 or txs[0].operation_type not in ("INTEREST", "FEE"):
                g.estado, g.detalle = "rara", "la fila neta no se pudo interpretar"
                break
            tx = txs[0]
            # Pesos en una cuenta marcada en dólares (daño viejo: medido el 02/12 en 5
            # cuentas). El persister pasa la ganancia a dólares según la moneda de la
            # CUENTA: 2,2 millones de pesos de interés serían 2,2 millones de dólares.
            # Hoy la vista previa ya rechaza esos pesos; acá tampoco se tocan.
            if (tx.currency or "").upper() == "ARS" and _moneda_broker(ps[0].broker) != "ARS":
                g.estado = "cuenta_en_dolares"
                g.detalle = "pesos en una cuenta marcada en dólares"
                break
            signo = 1.0 if tx.operation_type == "INTEREST" else -1.0
            if abs(signo * float(tx.gross_amount or 0) - sum(p.monto for p in ps)) > _TOL:
                g.estado, g.detalle = "rara", "la fila neta no suma lo que sus patas"
                break
            # La huella con el broker del ARCHIVO, como en la vista previa; la fila
            # se guarda en la cuenta donde vive la plata de sus patas.
            neta.huella = _pipeline._row_fingerprint(tx)
            tx.broker = ps[0].broker
            if all(p.usd is not None for p in ps):
                tx.gross_amount_usd = abs(sum(p.usd for p in ps))
            else:
                # Sin el dólar de alguna pata: el que estamparía la vista previa
                # (el de la fecha en las cuentas con dólar histórico).
                if tc_vivo is None:
                    tc_vivo = _pipeline._read_user_tc_blue(conn, uid)
                    hist = fx_version_lectura(conn, uid) == FX_V2
                tx.gross_amount_usd = _pipeline.stamp_tx_gross_usd(
                    tx, tc_vivo, conn=conn if hist else None, date=tx.date if hist else None)
            if tx.operation_type == "INTEREST":
                neta.ganancia_usd = round(_persister.dolares_de_un_cobro(
                    conn, uid, tx, _moneda_broker(tx.broker)), 2)
            neta.tx = tx
            g.netas.append(neta)
        if g.estado != "a_reparar":
            g.netas = []
            continue
        # Lo que se apaga y lo que entra tiene que mover lo mismo en cada cuenta.
        caja: Dict[str, float] = defaultdict(float)
        for p in g.patas:
            caja[p.broker] -= p.monto
        for n in g.netas:
            caja[n.tx.broker] += (1.0 if n.tx.operation_type == "INTEREST" else -1.0) * float(n.tx.gross_amount)
        if any(abs(v) > _TOL for v in caja.values()):
            g.estado, g.detalle, g.netas = "rara", "la caja no daría igual", []

    # ¿La fila neta YA está en otro lote? No debería: el importador nuevo no netea
    # un día que el usuario ya tiene con las patas sueltas (`cauciones.en_la_base`,
    # `netear(ya_en_patas=…)`), así que re-subir un Excel superpuesto deja esas
    # patas como repetidas. Si aparece igual, agregarla acá contaría el interés dos
    # veces: esa caución no se toca y se cuenta.
    reparar = [g for g in grupos if g.estado == "a_reparar"]
    huellas = sorted({n.huella for g in reparar for n in g.netas})
    afuera: set = set()
    for k in range(0, len(huellas), 500):
        tanda = huellas[k:k + 500]
        afuera.update(t["fingerprint"] for t in conn.execute(
            f"""SELECT n.fingerprint
                  FROM import_normalized_tx n JOIN import_batches b ON b.id = n.batch_id
                 WHERE b.user_id=? AND b.status='confirmed' AND n.batch_id<>?
                   AND n.fingerprint IN ({",".join("?" * len(tanda))})""",
            (uid, batch_id, *tanda)).fetchall())
    for g in reparar:
        if any(n.huella in afuera for n in g.netas):
            g.estado, g.netas = "rara", []
            g.detalle = "su fila neta ya está en otro lote"

    # ¿Alguna pata está viva TAMBIÉN en otro lote? (el mismo archivo subido dos
    # veces sin que el anti-duplicados lo reconociera). No se arregla acá: se cuenta.
    # Una consulta por lote, no una por pata: contra producción cada vuelta cuesta.
    reparar = [g for g in grupos if g.estado == "a_reparar"]
    if reparar:
        fechas = [p.fecha for g in reparar for p in g.patas]
        en_otros = {(t["operation_type"], str(t["date"])[:10], round(abs(float(t["gross_amount"] or 0)), 2))
                    for t in conn.execute(
                        """SELECT n.operation_type, n.date, n.gross_amount
                             FROM import_normalized_tx n JOIN import_batches b ON b.id = n.batch_id
                            WHERE b.user_id=? AND b.status='confirmed' AND n.batch_id<>?
                              AND n.excluded_at IS NULL
                              AND n.operation_type IN ('DEPOSIT','WITHDRAW','INTEREST','FEE')
                              AND n.date >= ? AND n.date <= ?""",
                        (uid, batch_id, min(fechas), max(fechas) + "T99")).fetchall()}
        for g in reparar:
            g.en_otro_lote = any((p.op, p.fecha, round(abs(p.monto), 2)) in en_otros
                                 for p in g.patas)

    return PlanLote(uid=uid, batch_id=batch_id, formato=b["parser_format"] or "",
                    confirmado=str(b["confirmed_at"] or "")[:10], grupos=grupos,
                    sin_netear=sin_netear)


def resumen_lote(plan: PlanLote) -> dict:
    """Los números de un lote para el «sólo mirar»."""
    out = {"uid": plan.uid, "lote": plan.batch_id, "formato": plan.formato,
           "confirmado": plan.confirmado, "sin_netear": plan.sin_netear,
           "estados": defaultdict(int), "en_otro_lote": 0,
           "interes": defaultdict(float), "costo": defaultdict(float),
           # Lo que deja de ser capital aportado: los depósitos menos los retiros
           # de las patas, en dólares estampados (lo que suma el recálculo) y en
           # la moneda de cada pata.
           "aportado_usd": 0.0, "aportado_nativo": defaultdict(float),
           # La ganancia realizada que se corrige: la que hoy cuentan las patas que
           # entraron como INTERÉS (inviu: capital + interés) y la que deja la fila
           # neta (el interés real), en dólares estampados.
           "ganancia_sale_usd": 0.0, "ganancia_entra_usd": 0.0,
           "patas_sin_dolar": 0, "desde": None, "hasta": None}
    out["por_que_raras"] = defaultdict(int)
    for g in plan.grupos:
        out["estados"][g.estado] += 1
        if g.estado == "rara":
            out["por_que_raras"][g.detalle] += 1
        if g.estado != "a_reparar":
            continue
        out["en_otro_lote"] += 1 if g.en_otro_lote else 0
        out["desde"] = min(out["desde"] or g.fecha, g.fecha)
        out["hasta"] = max(out["hasta"] or g.fecha, g.fecha)
        for n in g.netas:
            k = "interes" if n.tx.operation_type == "INTEREST" else "costo"
            out[k][(n.tx.currency or "").upper()] += float(n.tx.gross_amount)
            out["ganancia_entra_usd"] += n.ganancia_usd
        for p in g.patas:
            out["ganancia_sale_usd"] += p.ganancia_usd
            if p.op in ("DEPOSIT", "WITHDRAW"):
                out["aportado_nativo"][p.moneda] += p.monto
                if p.usd is None:
                    out["patas_sin_dolar"] += 1
                else:
                    out["aportado_usd"] += p.usd
    return out


# ─── Aplicar (escribe) ───────────────────────────────────────────────────────

class _CajaAnotada:
    """Los helpers del confirm, salvo la caja: en vez de moverla, anota cuánto la
    movería cada fila neta. La reparación no mueve plata —lo que sale con las
    patas y lo que entra con la fila neta es lo mismo— y, sobre todo, no la saca
    y la vuelve a poner: una caja en dólares que queda en cero un instante pierde
    su precio de compra (`efectivo.mover`)."""

    def __init__(self, helpers, conn, uid):
        self._h, self._conn, self._uid = helpers, conn, uid
        self.movido: Dict[str, float] = defaultdict(float)

    def __getattr__(self, nombre):
        return getattr(self._h, nombre)

    def _adjust_broker_cash(self, conn, uid, broker, delta, **_kw):
        import efectivo
        self.movido[broker] += float(delta)
        fila = efectivo.caja(conn, uid, broker)
        return fila["id"] if fila else None


class NoSeReparo(Exception):
    pass


def aplicar_lote(conn, m, uid: int, batch_id: str, hoy: str) -> dict:
    """Repara UN lote en una transacción. `m` = el módulo `main` (la cascada, el
    turno, los helpers del confirm). Devuelve lo hecho."""
    with conn:
        m._tomar_turno_de_la_puerta(conn, uid)
        m._tomar_turno(conn, uid)
        # Se planea OTRA VEZ con el turno tomado: nada lo cambia hasta el commit.
        plan = planear_lote(conn, uid, batch_id)
        grupos = plan.a_reparar() if plan else []
        if not grupos:
            return {"lote": batch_id, "reparadas": 0}
        antes = m._foto_contable(conn, uid)   # antes de la primera escritura
        tc_blue = _persister.tc_blue_de_la_config(conn, uid)
        caja = _CajaAnotada(m._import_helpers, conn, uid)
        apagadas: List[int] = []
        sale: Dict[str, float] = defaultdict(float)      # lo que movían las patas, por cuenta
        for g in grupos:
            tx_ids = [p.tx_id for p in g.patas]
            if conn.execute(
                    f"UPDATE import_normalized_tx SET excluded_at=datetime('now'), excluded_by=? "
                    f"WHERE id IN ({','.join('?' * len(tx_ids))}) AND excluded_at IS NULL",
                    (uid, *tx_ids)).rowcount != len(tx_ids):
                raise NoSeReparo("otra escritura tocó una pata en el medio")
            for p in g.patas:
                # Lo que creó la pata: la operación «Interés» inflada de inviu y los
                # enlaces (igual que borrar un movimiento importado).
                conn.execute(
                    """DELETE FROM operations WHERE user_id=? AND id IN (
                         SELECT operation_id FROM import_op_links
                          WHERE batch_id=? AND raw_row_id=? AND operation_id IS NOT NULL)""",
                    (uid, batch_id, p.raw_id))
                conn.execute("DELETE FROM import_op_links WHERE batch_id=? AND raw_row_id=?",
                             (batch_id, p.raw_id))
                sale[p.broker] += p.monto
            for n in g.netas:
                data = dict(n.fila.data)
                data[_cauciones.MARCA_REPARACION] = {"patas": [p.raw_id for p in n.patas],
                                                      "fecha": hoy}
                raw_id = conn.execute(
                    "INSERT INTO import_raw_rows (batch_id, row_index, raw_json, status, errors_json) "
                    "VALUES (?,?,?,'valid',NULL)",
                    (batch_id, n.fila.row_index, json.dumps(data, ensure_ascii=False))).lastrowid
                _pipeline.guardar_tx_normalizada(conn, batch_id, raw_id, n.tx, fingerprint=n.huella)
                if n.tx.operation_type == "INTEREST":
                    _persister._persist_dividend_or_interest(
                        conn, uid, batch_id, raw_id, n.tx, caja, tc_blue=tc_blue)
                else:
                    _persister._persist_cash_out(
                        conn, uid, batch_id, raw_id, n.tx, caja, tc_blue=tc_blue)
            apagadas += tx_ids
        for b in set(sale) | set(caja.movido):
            if abs(sale[b] - caja.movido[b]) > _TOL:
                raise NoSeReparo(f"la caja de «{b}» no da igual ({sale[b]:.2f} vs "
                                 f"{caja.movido[b]:.2f}): no se toca el lote")
        desde = min(p.fecha for g in grupos for p in g.patas)
        brokers = {p.broker for g in grupos for p in g.patas}
        m._cascade_after_movement_delete(
            conn, uid, desde, brokers, antes=antes,
            entrada=m._entrada_de_importado(conn, batch_id, apagadas))
    m._ai_cache_invalidate(uid)
    return {"lote": batch_id, "reparadas": len(grupos), "patas_apagadas": len(apagadas)}


# ─── Línea de comando ────────────────────────────────────────────────────────

def _conexion_supabase_solo_lectura():
    """Producción, en SÓLO LECTURA: la sesión rechaza cualquier escritura. Sin
    `import main` (al importarse con la base de producción corre su arranque)."""
    import pgshim
    with open(os.path.expanduser("~/.rendi-supabase-url")) as f:
        dsn = f.read().strip()
    conn = pgshim.connect(dsn)
    conn.execute("SET default_transaction_read_only = on")
    conn.commit()        # la transacción que abrió el SET termina; las que siguen son de sólo lectura
    ro = conn.execute("SHOW transaction_read_only").fetchone()[0]
    if str(ro).lower() != "on":
        conn.close()
        sys.exit("✋ La conexión no quedó en sólo lectura. No se leyó nada.")
    return conn


def _conexion_local():
    import main
    return main.get_db()


def _fmt(x: float) -> str:
    return f"{x:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")


def mirar(conn, uid: Optional[int], por_cliente: bool) -> dict:
    totales = {"cuentas": set(), "lotes": 0, "estados": defaultdict(int), "sin_netear": 0,
               "interes": defaultdict(float), "costo": defaultdict(float),
               "aportado_usd": 0.0, "aportado_nativo": defaultdict(float),
               "ganancia_sale_usd": 0.0, "ganancia_entra_usd": 0.0,
               "en_otro_lote": 0, "patas_sin_dolar": 0,
               "formatos": defaultdict(set), "por_que_raras": defaultdict(int),
               "cuentas_en_dolares": set()}
    lineas = []
    for u, bid in lotes_con_cauciones(conn, uid):
        plan = planear_lote(conn, u, bid)
        if not plan:
            continue
        r = resumen_lote(plan)
        totales["lotes"] += 1
        totales["sin_netear"] += r["sin_netear"]
        for k, v in r["estados"].items():
            totales["estados"][k] += v
        if r["estados"].get("cuenta_en_dolares"):
            totales["cuentas_en_dolares"].add(u)
        if r["estados"].get("a_reparar"):
            totales["cuentas"].add(u)
            totales["formatos"][r["formato"]].add(u)
        for k in ("interes", "costo", "aportado_nativo"):
            for mon, v in r[k].items():
                totales[k][mon] += v
        totales["aportado_usd"] += r["aportado_usd"]
        totales["ganancia_sale_usd"] += r["ganancia_sale_usd"]
        totales["ganancia_entra_usd"] += r["ganancia_entra_usd"]
        totales["en_otro_lote"] += r["en_otro_lote"]
        totales["patas_sin_dolar"] += r["patas_sin_dolar"]
        for k, v in r["por_que_raras"].items():
            totales["por_que_raras"][k] += v
        if por_cliente:
            lineas.append(r)
    if por_cliente:
        print("uid   lote      formato              confirmado  días  ya  fuera  borr  raras  "
              "interés ARS        interés USD   gastos ARS   aportado que sale (US$)  "
              "ganancia sale / entra (US$)")
        for r in lineas:
            e = r["estados"]
            print(f"{r['uid']:<5} {r['lote'][:8]}  {r['formato'][:20]:<20} {r['confirmado']:<10} "
                  f"{e.get('a_reparar', 0):>5} {e.get('reparada', 0):>3} {e.get('fuera_del_lote', 0):>6} "
                  f"{e.get('pata_borrada', 0):>5} {e.get('rara', 0):>6}  "
                  f"{_fmt(r['interes'].get('ARS', 0)):>16} {_fmt(r['interes'].get('USD', 0)):>12} "
                  f"{_fmt(r['costo'].get('ARS', 0)):>12} {_fmt(r['aportado_usd']):>16}  "
                  f"{_fmt(r['ganancia_sale_usd']):>12} / {_fmt(r['ganancia_entra_usd'])}")
        print()
    e = totales["estados"]
    print("== Cauciones que entraron sueltas en imports confirmados ==")
    print(f"   cuentas a reparar: {len(totales['cuentas'])}  ·  lotes con cauciones: {totales['lotes']}")
    for fmt_, us in sorted(totales["formatos"].items()):
        print(f"     {fmt_ or '(sin formato)'}: {len(us)} cuentas")
    print(f"   días de caución a reparar: {e.get('a_reparar', 0)}")
    print(f"   NO se tocan, cuenta marcada en dólares con pesos adentro: "
          f"{e.get('cuenta_en_dolares', 0)} días en {len(totales['cuentas_en_dolares'])} cuentas "
          f"(primero hay que corregir la moneda de esa cuenta)")
    print(f"   ya reparados: {e.get('reparada', 0)}  ·  fuera del lote (repetidos de otro): "
          f"{e.get('fuera_del_lote', 0)}  ·  con una pata borrada por la persona: "
          f"{e.get('pata_borrada', 0)}  ·  raros (no se tocan): {e.get('rara', 0)}")
    for motivo, n in sorted(totales["por_que_raras"].items()):
        print(f"     raro, {motivo}: {n}")
    print(f"   cauciones que el importador nuevo TAMPOCO junta (les falta una pata…): "
          f"{totales['sin_netear']}")
    print(f"   interés que pasa a ganancia: {_fmt(totales['interes'].get('ARS', 0))} ARS"
          f" + {_fmt(totales['interes'].get('USD', 0))} USD")
    if totales["costo"]:
        print("   costos (gastos de cauciones en dólares, tomadoras): "
              + " + ".join(f"{_fmt(v)} {k}" for k, v in sorted(totales["costo"].items())))
    print(f"   capital aportado que deja de serlo: US$ {_fmt(totales['aportado_usd'])} "
          f"(en dólares estampados; "
          + " + ".join(f"{_fmt(v)} {k}" for k, v in sorted(totales["aportado_nativo"].items()))
          + " en su moneda)")
    print(f"   ganancia realizada: deja de contar US$ {_fmt(totales['ganancia_sale_usd'])} "
          f"(patas que entraron como interés con el capital adentro: inviu) y pasa a "
          f"contar US$ {_fmt(totales['ganancia_entra_usd'])} (el interés real, al dólar "
          f"de la config de cada cuenta: así lo anota la app)")
    if totales["patas_sin_dolar"]:
        print(f"   ⚠️ patas sin dólar estampado (no entran en el US$ de arriba): "
              f"{totales['patas_sin_dolar']}")
    print(f"   días de caución que TAMBIÉN están vivos en otro lote (doble conteo previo, "
          f"no lo arregla esto): {totales['en_otro_lote']}")
    # Las que suben más de un Excel del mismo formato: con el arreglo del importador
    # publicado y su lote todavía sin reparar, el próximo Excel que se superponga
    # suma el interés OTRA VEZ (la fila neta no tiene la huella de las patas).
    resuben = {(int(r["user_id"]), r["parser_format"]) for r in conn.execute(
        "SELECT user_id, parser_format FROM import_batches WHERE status='confirmed' "
        "GROUP BY user_id, parser_format HAVING COUNT(*) > 1").fetchall()}
    n_resuben = len({u for f, us in totales["formatos"].items() for u in us if (u, f) in resuben})
    totales["resuben"] = n_resuben
    print(f"   cuentas a reparar que ya subieron más de un Excel del mismo formato: {n_resuben}")
    return totales


def main_cli(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--supabase", action="store_true",
                    help="leer producción (~/.rendi-supabase-url) en sólo lectura")
    ap.add_argument("--uid", type=int, default=None, help="una sola cuenta")
    ap.add_argument("--por-cliente", action="store_true",
                    help="una línea por cuenta (en producción: con permiso de Nico)")
    ap.add_argument("--aplicar", action="store_true", help="reparar (escribe)")
    a = ap.parse_args(argv)
    if a.aplicar and a.supabase:
        sys.exit("✋ --supabase es sólo para mirar. Para reparar producción, correr con "
                 "DATABASE_URL de producción y sin --supabase.")
    if not a.aplicar:
        conn = _conexion_supabase_solo_lectura() if a.supabase else _conexion_local()
        try:
            mirar(conn, a.uid, a.por_cliente)
        finally:
            conn.close()
        print("\n(sólo mirar: no se escribió nada. Para reparar: --aplicar)")
        return 0

    import main as m
    from fechas import hoy_art_date
    hoy = hoy_art_date().isoformat()
    conn = m.get_db()
    hechos, fallidos = [], []
    try:
        for u, bid in lotes_con_cauciones(conn, a.uid):
            try:
                r = aplicar_lote(conn, m, u, bid, hoy)
                if r["reparadas"]:
                    hechos.append((u, r))
                    print(f"  ✅ cuenta {u} lote {bid[:8]}: {r['reparadas']} días de caución "
                          f"reparados ({r['patas_apagadas']} patas apagadas)")
            except Exception as ex:   # noqa: BLE001 — un lote que falla no frena a los demás
                fallidos.append((u, bid, str(ex)))
                print(f"  ❌ cuenta {u} lote {bid[:8]}: {ex} — no se tocó")
    finally:
        conn.close()
    print(f"\n== Reparados {len(hechos)} lotes de {len({u for u, _ in hechos})} cuentas · "
          f"{len(fallidos)} sin tocar por error ==")
    return 1 if fallidos else 0


if __name__ == "__main__":
    sys.exit(main_cli())
