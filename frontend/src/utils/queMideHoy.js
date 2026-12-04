// queMideHoy — qué mide cada «hoy» de la app, con las palabras de la pantalla.
// ═══════════════════════════════════════════════════════════════════════════
// La app tiene DOS respuestas a «¿cuánto se movió hoy mi cartera?», y las dos
// están bien:
//
//   · EN DÓLARES, DESDE ANOCHE — la tarjeta «Hoy» del Dashboard, «P&L Día» del
//     inicio del celular, «Δ último cierre» de Reportes y el mail de las 18:30
//     (evolution.js `computeDailyPnl`, main.movimiento_del_dia). Valúa la
//     cartera al MEP contra la foto de anoche: si hay pesos, lo que se movió el
//     dólar también cuenta.
//   · PAPEL POR PAPEL — «Var. día» de la Cartera (compu y celular), «Hoy tus
//     activos» del Mapa de tu cartera y el chat (utils/variacionDelDia.js,
//     backend/cartera_hoy.py): cada papel contra su cierre anterior, en su
//     moneda, con el dólar quieto.
//
// Medido el 2026-12-03 en el reclamo «no concuerda» (todo CEDEARs en pesos):
// tarjeta −US$ 60 (−0,35 %), «Var. día» ≈ −US$ 114 (−0,67 %). US$ 24 de la
// diferencia eran el MEP (bajó de 1.655,60 a 1.653,25) y US$ 30 el punto de
// partida (la foto anota el último precio operado, NVDA 11.100; el cierre
// publicado era 11.170).
//
// Decisión de Nico (2026-12-03, «Camino 1»): no se cambia ninguna de las dos
// cuentas; cada una dice qué mide, siempre, con ESTOS textos. Que la columna
// del celular se llamara «Hoy» —el mismo nombre que la tarjeta— era la mitad
// del problema: ahora es «Var. día» en las dos Carteras.
//
// El servidor dice lo mismo con sus palabras (las instrucciones del chat, la
// nota del ✦, el renglón «papel por papel» del mail):
// backend/tests/test_que_mide_hoy.py lee ESTE archivo y se pone rojo si allá
// dejan de usar `VAR_DIA` o `PAPEL_POR_PAPEL`.

/** El nombre de la medida papel por papel, en la Cartera de la compu y del celular. */
export const VAR_DIA = 'Var. día'

/** Cómo se nombra la medida papel por papel donde no está la columna. */
export const PAPEL_POR_PAPEL = 'papel por papel'

/** Lo que va debajo de la tarjeta «Hoy» cuando mide exactamente desde anoche. */
export const EN_DOLARES_DESDE_ANOCHE = 'en dólares, desde anoche'

/** Lo mínimo: donde la fecha ya está dicha al lado («vs 02/12» en Reportes). */
export const EN_DOLARES = 'en dólares'

/** El globo de «Var. día» (la columna de las dos Carteras). */
export const QUE_MIDE_VAR_DIA =
  'Cada papel contra su cierre anterior, en su moneda. No incluye lo que se movió ' +
  'el dólar: por eso puede no coincidir con «Hoy» del Dashboard, que mide en dólares desde anoche.'

/** El globo del renglón «Hoy tus activos, papel por papel» del mapa. */
export const QUE_MIDE_PAPEL_POR_PAPEL =
  'Cada papel contra su cierre anterior, en su moneda, sin lo que se movió el dólar: lo ' +
  'mismo que «Var. día» de la Cartera. «Hoy» del Dashboard mide en dólares desde anoche y puede dar distinto.'

/** Para el globo de «Rendimiento» del Dashboard: por qué «Hoy» se mueve con el dólar. */
export const QUE_MIDE_EN_DOLARES =
  'Medido en dólares, al MEP. Si tenés pesos (CEDEARs, bonos, acciones locales), lo que se ' +
  'mueve el dólar también cuenta: si el MEP baja, tus pesos valen más dólares aunque el precio ' +
  'en pesos no haya cambiado.'

/** El remate de ese globo: dónde está la otra respuesta y por qué da distinto. */
export const HOY_NO_ES_VAR_DIA =
  'Por eso «Hoy» puede no coincidir con «Var. día» de la Cartera, que mide cada papel ' +
  'contra su cierre anterior, sin el dólar. Las dos cuentas están bien: miden cosas distintas.'

/**
 * Qué mide la tarjeta del día, para el renglón de abajo del número.
 *
 * `r` es lo que devuelve `computeDailyPnl` ({ dayDiff, prevDate }). «Desde
 * anoche» sólo es cierto si la base es la foto de ayer (`dayDiff === 1`): si
 * faltaron fotos la tarjeta se llama «Últimos N días» y el renglón dice desde
 * qué fecha. Sin fecha, sólo la moneda (nunca un «anoche» que no sea).
 * `moneda`: la de la pantalla; en pesos, «medido en dólares…» (ver `conMoneda`).
 */
export function enDolaresDesde(r, moneda = 'USD') {
  let t
  if (r && r.dayDiff === 1) t = EN_DOLARES_DESDE_ANOCHE
  else {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((r && r.prevDate) || '')
    t = m ? `${EN_DOLARES}, desde el ${m[3]}/${m[2]}` : EN_DOLARES
  }
  return conMoneda(t, moneda)
}

/** «en dólares» de Reportes (la fecha ya está al lado), según la moneda en que se mira. */
export function enDolares(moneda = 'USD') {
  return conMoneda(EN_DOLARES, moneda)
}

// Mirando en pesos, el MONTO de la tarjeta está en pesos (los dólares pasados al
// dólar de hoy) y lo que es en dólares es la MEDIDA. «−$ 99.500 · en dólares»
// se lee como que el rótulo o el monto están mal: ahí dice «medido en dólares».
function conMoneda(t, moneda) {
  return moneda === 'ARS' ? `medido ${t}` : t
}
