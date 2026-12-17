// AceptarLegales — la casilla «Acepto los Términos y Condiciones y la Política de
// Privacidad», con los dos textos abajo para leerlos.
//
// La usan LAS DOS puertas por las que una persona crea su acceso a Rendi:
//   · el registro (pages/Login.jsx, modo «Crear cuenta»), y
//   · «Activá tu cuenta» (pages/ClaimAccount.jsx), cuando el cliente de un asesor
//     reclama la cuenta que el asesor le cargó.
// Vive en un solo lugar a propósito: si mañana cambia el texto o se agrega un
// tercer documento, se cambia una vez y las dos pantallas dicen lo mismo.
// «Continuar con Google» (components/BotonGoogle.jsx) no lleva casilla: el
// aviso debajo del botón dice que continuar es aceptarlos, con los mismos dos
// links; si se agrega un documento acá, va también allá.
//
// La casilla NO es lo único que frena: el servidor rechaza el alta sin
// `acepta_terminos` (main.py, `/api/auth/register` y `/api/auth/claim`) y guarda
// cuándo se aceptó (`users.legales_aceptados_at`).
//
// Los links abren en una pestaña NUEVA: si abrieran en la misma, la persona
// perdería lo que ya escribió en el formulario.

export const LEGALES_SIN_ACEPTAR =
  'Para seguir tenés que aceptar los Términos y Condiciones y la Política de Privacidad.'

export default function AceptarLegales({ aceptado, onCambio, marcarFalta = false }) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-start gap-2.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={aceptado}
          onChange={e => onCambio(e.target.checked)}
          aria-invalid={marcarFalta && !aceptado ? 'true' : undefined}
          className={`mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded accent-data-violet ${
            marcarFalta && !aceptado ? 'outline outline-2 outline-offset-1 outline-red-500' : ''
          }`}
        />
        <span className="text-xs text-ink-1 leading-relaxed">
          Acepto los Términos y Condiciones y la Política de Privacidad.
        </span>
      </label>
      <p className="pl-[26px] text-xs text-ink-3 leading-relaxed">
        Leer los{' '}
        <a href="/terminos" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">
          Términos y Condiciones
        </a>
        {' '}y la{' '}
        <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">
          Política de Privacidad
        </a>
      </p>
    </div>
  )
}
