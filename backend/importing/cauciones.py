"""Cauciones: plata prestada por 1–30 días. Lo único que es del usuario es el INTERÉS.

Una caución colocadora es prestar los pesos (o dólares) que sobran en la cuenta
por unos días a cambio de un interés. El broker la muestra como DOS boletos con
la MISMA fecha de concertación — los códigos son de BYMA, iguales en cualquier
broker que liquide por ahí (Balanz, inviu, …):

    Boleto / 8895532 / APCOLCON / 0 / $   → −25.000.000,00   (sale el capital)
    Boleto / 8895533 / APCOLFUT / 1 / $   → +25.013.851,98   (vuelve capital + interés)

Los parsers leen cada fila por su signo. Balanz (y el lector genérico que arma la
IA) emitían RETIRO por la que sale y DEPÓSITO por la que vuelve: la caja cerraba,
pero los 13.851,98 de interés quedaban contados como PLATA QUE PUSO EL CLIENTE
(capital aportado) en vez de como GANANCIA. inviu emitía COMISIÓN por la que sale
e INTERÉS por la que vuelve, y eso era peor: la comisión no entra en la ganancia
realizada (el recálculo sólo cuenta operaciones) pero el interés sí, así que la
ganancia realizada quedaba inflada por TODO el capital caucionado (25.013.851,98
en vez de 13.851,98).

LA REGLA, para todos los formatos (corre en `pipeline.run_preview` sobre la
salida de CUALQUIER parser, igual que `movimientos_internos`):

  · Las patas de un mismo día se juntan por (broker, fecha de concertación,
    colocadora/tomadora, moneda de la caución). Medido en la copia de producción
    del 2026-12-02: 3.231 grupos de Balanz, 3.230 con sus dos lados. NO se
    aparean por número de boleto: en los exports de 2022–2023 la pata futura
    lleva un número ANTERIOR y lejano al de la contado, y cuando se colocan dos
    cauciones el mismo día los números se intercalan.
  · Un grupo con contado Y futuro se reemplaza por UNA fila por moneda con el
    NETO: positivo → INTERÉS (ganancia), negativo → COMISIÓN (costo). Así:
      - colocadora en pesos   → INTERÉS por lo que volvió de más.
      - colocadora en dólares → INTERÉS en dólares + COMISIÓN en pesos (Balanz
        cobra los gastos de la caución en dólares en una tercera fila en pesos).
      - tomadora (APTOM…)     → COMISIÓN: pediste prestado y devolviste más.
      - una colocación que vuelve partida en 2 o 3 pagos (visto en 5 grupos)
        → el neto del grupo es el interés igual.
    La caja por moneda queda EXACTAMENTE igual que sumando las patas: lo único
    que cambia es que el interés deja de ser aporte.
  · Un grupo al que le falta un lado, o cuyo neto no parece un interés (signo
    al revés, o más del 25 % del capital — el máximo real medido es 3,4 %), NO
    se toca: queda como lo emitió el parser, con una nota que lo dice. No
    inventamos un interés ni una pérdida que el archivo no muestra.

RE-IMPORTS QUE SE SOLAPAN (el anti-duplicados reconoce una fila por su huella:
fecha + broker + tipo + activo + cantidad + precio + monto, ver
`pipeline._fp_from`). Neteado, un día de caución cambia de forma y su huella ya
no coincide con la de lo que el usuario importó antes. Dos reglas lo cubren, y
las dos miran lo que YA está en la base (`en_la_base`):

  · Día que el usuario ya tiene con las PATAS sueltas (todo lo importado antes
    de este arreglo; medido: 5 usuarios con días de caución en dos lotes) → ese
    día NO se netea en el archivo nuevo (`netear(..., ya_en_patas=…)`). Sus
    patas tienen la huella de siempre y se omiten como repetidas; si al lote
    viejo le faltaba una, entra la que falta. Sin esto, el interés del día
    entraba OTRA VEZ como interés encima de las patas viejas: contado dos veces.
  · Pata suelta de un día que ya está NETEADO en la base → es una repetida
    (`patas_ya_neteadas`, desde `pipeline.repeticiones`): ese día ya está
    contado entero. Sin esto, la pata entraba y movía la caja por el capital.
"""
from __future__ import annotations

import re
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set, Tuple

from .normalizer import _coerce_op_type, _norm_currency, parse_date, parse_number
from .schema import (OP_DEPOSIT, OP_DIVIDEND, OP_FEE, OP_INTEREST, OP_TAX,
                     OP_WITHDRAW, RawRow, tx_vivas)

# "boleto / <nro> / AP(COL|TOM)(CON|FUT)[C] / <días> / <moneda>" sobre el texto
# normalizado. El sufijo opcional es la "C" de APTOMCONC/APTOMFUTC (visto así en
# un export real de Balanz).
_PATA = re.compile(
    r"^boleto / (?P<nro>\d+) / ap(?P<fam>col|tom)(?P<lado>con|fut)c?"
    r"(?: / (?P<dias>\d+))?(?: / (?P<mon>[^/]*?))?\s*$")

# Las notas de las filas que emite `netear` (ver abajo): reconocerlas en la base
# es lo que dice que un día ya está neteado.
_NETA = re.compile(
    r"^(?:interes|costo|gastos|reintegro) de caucion (?P<tipo>colocadora|tomadora) \(boletos ")

# Separa la nota que `netear` agrega a una pata que deja como vino.
_SEP_NOTA = " · "

_ENTRA = {OP_INTEREST, OP_DIVIDEND, OP_DEPOSIT}
_SALE = {OP_FEE, OP_TAX, OP_WITHDRAW}

# La clave que lleva, en `import_raw_rows.raw_json`, la fila neta que agregó la
# reparación de un import que entró ANTES de este paso (scripts/reparar_cauciones.py):
# {"patas": [ids de import_raw_rows de las patas que reemplaza], "fecha": día}.
# Las patas siguen guardadas en el lote (apagadas): «Editar y rehacer»
# (`pipeline.reconstruct_csv_from_batch`) saltea la fila neta y las vuelve a juntar.
MARCA_REPARACION = "_reparacion_caucion"

# Un neto mayor a esto (sobre el capital colocado) no es un interés: es una pata
# que falta. El máximo real medido es 3,4 % (p99 1,2 %); 25 % deja margen para
# plazos largos con tasas altas sin tragarse un capital entero.
_TOPE_INTERES = 0.25


def _texto(s: Optional[str]) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().lower()


def _sin_nota(notas: Optional[str]) -> str:
    """La descripción del broker, sin la nota que `netear` le agrega a una pata."""
    return str(notas or "").split(_SEP_NOTA)[0].strip()


def _moneda_caucion(tok: Optional[str]) -> Optional[str]:
    """La moneda de la CAUCIÓN según el boleto ("$" / "usd" / "U$S"), que puede no
    ser la de la fila: los gastos de una caución en dólares vienen en pesos."""
    t = (tok or "").strip().lower().replace(" ", "")
    if not t:
        return None
    if t in ("$", "ars", "pesos", "peso"):
        return "ARS"
    if t.startswith("u") or t.startswith("dol") or t in ("mep", "cable", "ccl"):
        return "USD"
    return None


def pata_de_caucion(notas: Optional[str]) -> Optional[Dict[str, str]]:
    """Si la fila es una pata de caución, sus partes; si no, None. Reconoce
    también la pata a la que `netear` le agregó una nota (ya importada así)."""
    m = _PATA.match(_texto(_sin_nota(notas)))
    if not m:
        return None
    return {"nro": m.group("nro"), "fam": m.group("fam"), "lado": m.group("lado"),
            "mon": _moneda_caucion(m.group("mon")) or ""}


def hay_patas(notas: Iterable[Optional[str]]) -> bool:
    """¿Alguna de estas notas es una pata de caución? Para no consultar la base
    en los imports que no traen cauciones (casi todos)."""
    return any(pata_de_caucion(n) for n in notas)


def fila_neta_de_caucion(notas: Optional[str]) -> Optional[str]:
    """'col' / 'tom' si la fila es una de las que emite `netear`; si no, None."""
    m = _NETA.match(_texto(notas))
    if not m:
        return None
    return "col" if m.group("tipo") == "colocadora" else "tom"


def en_la_base(conn, uid: int) -> Tuple[Set[tuple], Set[tuple]]:
    """Los días de caución que el usuario YA tiene en lotes confirmados:
    (con patas sueltas → {(fecha, 'col'|'tom', moneda)}, neteados → {(fecha, 'col'|'tom')}).

    Sin el broker en la clave a propósito: el nombre guardado es el de la cuenta
    (o su "· USD", o un nombre que el usuario le puso), no el del archivo. Si un
    usuario cauciona el mismo día desde DOS cuentas, lo peor que pasa es que ese
    día quede como antes del arreglo — nunca que se cuente dos veces."""
    patas: Set[tuple] = set()
    netas: Set[tuple] = set()
    try:
        filas = conn.execute(
            f"""SELECT n.date AS fecha, n.notes AS notas, n.currency AS moneda
                  FROM {tx_vivas('n', 'b')}
                 WHERE b.user_id = ?
                   AND (LOWER(n.notes) LIKE 'boleto / %/ ap%'
                        OR n.notes LIKE '% de caución %')""",
            (uid,)).fetchall()
    except Exception:       # tablas de import aún no existen (base nueva)
        return patas, netas
    for r in filas:
        fecha = parse_date(str(r["fecha"] or "")[:10])
        if not fecha:
            continue
        pata = pata_de_caucion(r["notas"])
        if pata:
            patas.add((fecha, pata["fam"], pata["mon"] or _norm_currency(r["moneda"]) or ""))
            continue
        fam = fila_neta_de_caucion(r["notas"])
        if fam:
            netas.add((fecha, fam))
    return patas, netas


def patas_ya_neteadas(txs: Iterable, netas: Set[tuple], saltear=()) -> Set[int]:
    """row_index de las patas de caución (ya normalizadas) cuyo día está NETEADO
    en la base: ese día ya está contado entero, la pata es una repetida."""
    if not netas:
        return set()
    out = set()
    for t in txs:
        if t.row_index in saltear:
            continue
        pata = pata_de_caucion(getattr(t, "notes", None))
        if pata and ((t.date or "")[:10], pata["fam"]) in netas:
            out.add(t.row_index)
    return out


def _fmt(x: float) -> str:
    return repr(round(x, 4))


@dataclass
class Caucion:
    """Una caución del archivo y qué se hace con ella (lo arma `planear`).

    `patas`: los índices (en la lista de filas) de TODAS sus patas.
    `filas`: si se netea, cada fila neta (una por moneda) con los índices de las
             patas que reemplaza, de menor a mayor —la fila va en el lugar de la
             primera—. Una moneda cuyo neto es 0 no deja fila, pero sus patas
             igual salen.
    `motivo`: si NO se netea porque no parece una caución completa, por qué; sus
             patas quedan como vinieron, con ese texto en las notas.
    `ya_en_patas`: si NO se netea porque el usuario ya tiene ese día con las patas
             sueltas (`en_la_base`); sus patas quedan como vinieron, sin nota.

    Lo usan el importador (`netear`) y la reparación de los imports que entraron
    antes de este paso (scripts/reparar_cauciones.py): las dos tienen que juntar
    las mismas patas en las mismas filas, o la reparación no dejaría lo mismo que
    volver a importar el archivo."""
    patas: List[int]
    filas: List[Tuple[RawRow, List[int]]] = field(default_factory=list)
    motivo: Optional[str] = None
    ya_en_patas: bool = False


def planear(raw_rows: List[RawRow], *, ya_en_patas: Optional[Set[tuple]] = None) -> List[Caucion]:
    """Las cauciones de un import, en el orden en que aparecen, y qué fila neta
    deja cada una. No cambia `raw_rows`. Ver el docstring del módulo."""
    ya_en_patas = ya_en_patas or set()
    # 1) Reconocer las patas y agruparlas.
    grupos: "OrderedDict[tuple, List[Tuple[int, str, float, Dict]]]" = OrderedDict()
    for i, r in enumerate(raw_rows):
        d = r.data or {}
        pata = pata_de_caucion(d.get("notas"))
        if not pata:
            continue
        op = _coerce_op_type(str(d.get("tipo") or ""))
        monto = parse_number(d.get("monto") or "")
        fecha = parse_date(str(d.get("fecha") or ""))
        if op not in _ENTRA and op not in _SALE:
            continue
        if monto is None or not fecha:
            continue
        mon_cauc = pata["mon"] or _norm_currency(d.get("moneda")) or ""
        # Fila sin moneda: es la de la caución (no una fila de gastos en otra).
        mon_fila = _norm_currency(d.get("moneda")) or mon_cauc
        clave = (_texto(d.get("broker")), fecha, pata["fam"], mon_cauc)
        # El signo, igual que el normalizer: una salida (RETIRO/COMISIÓN) siempre
        # resta; una entrada con monto NEGATIVO también resta (el normalizer la
        # convierte en retiro/comisión).
        if op in _SALE or monto < 0:
            firmado = -abs(monto)
        else:
            firmado = abs(monto)
        grupos.setdefault(clave, []).append((i, mon_fila, firmado, pata))

    plan: List[Caucion] = []
    for (_broker, fecha, fam, mon_cauc), patas in grupos.items():
        if (fecha, fam, mon_cauc) in ya_en_patas:
            # Ya importado con patas: quedan como vinieron (ver docstring).
            plan.append(Caucion(patas=sorted(p[0] for p in patas), ya_en_patas=True))
            continue
        principal = [p for p in patas if p[1] == mon_cauc]
        con = [p for p in principal if p[3]["lado"] == "con"]
        fut = [p for p in principal if p[3]["lado"] == "fut"]
        neto_principal = sum(p[2] for p in principal)
        capital = sum(abs(p[2]) for p in con)
        motivo = None
        if not con or not fut:
            motivo = "caución sin su otra pata en el archivo: quedó como movimiento de caja"
        elif (fam == "col" and neto_principal < 0) or (fam == "tom" and neto_principal > 0):
            motivo = "caución cuyo neto tiene el signo al revés: quedó como movimiento de caja"
        elif capital <= 0 or abs(neto_principal) > _TOPE_INTERES * capital:
            motivo = "caución cuyo neto no parece un interés: quedó como movimiento de caja"
        caucion = Caucion(patas=sorted(p[0] for p in patas), motivo=motivo)
        plan.append(caucion)
        if motivo:
            continue

        # 2) Grupo completo → una fila por moneda con el neto.
        por_moneda: "OrderedDict[str, List]" = OrderedDict()
        for p in sorted(patas, key=lambda p: p[0]):
            por_moneda.setdefault(p[1], []).append(p)
        nros = sorted({p[3]["nro"] for p in patas}, key=int)
        boletos = ", ".join(nros[:4]) + (" …" if len(nros) > 4 else "")
        tipo_caucion = "colocadora" if fam == "col" else "tomadora"
        for mon_fila, ps in por_moneda.items():
            neto = sum(p[2] for p in ps)
            primera = ps[0][0]
            if abs(neto) < 0.005:
                continue       # no movió plata en esta moneda: no hay fila que emitir
            if mon_fila == mon_cauc:
                if neto > 0:
                    tipo, que = "INTERES", "Interés"
                else:
                    tipo, que = "FEE", "Costo"
            else:
                # Moneda distinta de la caución = sus gastos (o un reintegro).
                tipo, que = ("INTERES", "Reintegro") if neto > 0 else ("FEE", "Gastos")
            base = dict(raw_rows[primera].data or {})
            for k in ("activo", "cantidad", "precio", "monto_usd", "comisiones",
                      "asset_type", "tc"):
                base.pop(k, None)
            base.update({"tipo": tipo, "monto": _fmt(abs(neto)),
                         "notas": f"{que} de caución {tipo_caucion} (boletos {boletos})"})
            caucion.filas.append((RawRow(row_index=raw_rows[primera].row_index, data=base),
                                  [p[0] for p in ps]))
    return plan


def netear(raw_rows: List[RawRow], *, ya_en_patas: Optional[Set[tuple]] = None) -> List[RawRow]:
    """Las filas de un import con cada caución completa reducida a su interés (o
    costo) neto por moneda. `ya_en_patas`: los días que el usuario ya tiene con
    las patas sueltas (`en_la_base`) — esos no se netean. Ver el docstring."""
    reemplazo: Dict[int, RawRow] = {}     # índice de la 1ª pata de cada moneda → fila neta
    descartar: set = set()
    anotar: Dict[int, str] = {}           # patas que se dejan como vinieron, con su motivo
    for c in planear(raw_rows, ya_en_patas=ya_en_patas):
        if c.ya_en_patas:
            continue
        if c.motivo:
            for i in c.patas:
                anotar[i] = c.motivo
            continue
        descartar.update(c.patas)
        for fila, patas in c.filas:
            reemplazo[patas[0]] = fila

    out: List[RawRow] = []
    for i, r in enumerate(raw_rows):
        if i in reemplazo:
            out.append(reemplazo[i])
            continue
        if i in descartar:
            continue
        if i in anotar:
            d = dict(r.data or {})
            # Sobre la descripción ORIGINAL: re-netear (Editar y rehacer) no repite la nota.
            d["notas"] = f"{_sin_nota(d.get('notas'))}{_SEP_NOTA}{anotar[i]}"
            r = RawRow(row_index=r.row_index, data=d)
        out.append(r)
    return out
