// useResumenCartera — cómo te llega el resumen de tu cartera al cierre.
// ═══════════════════════════════════════════════════════════════════════════
// Cada día hábil a las 18:30 de Argentina (cuando ya cerraron BYMA y Wall
// Street), cuánto ganó o perdió tu cartera en el día; los viernes, también la
// semana. Los números los arma el servidor con la cuenta de Reportes
// (backend/resumen_cartera.py).
//
// Lo leen dos lugares de /alertas, como el resumen del mercado: la tarjeta de
// «Crear alerta» (para elegir por dónde llega, o no recibirlo) y la fila de «Mis
// alertas» (para apagarlo). Vive una vez en la página y baja a las dos.
//
// Arranca en 'no' (opt-in): sin fila en el servidor, no llega nada.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../utils/api'
import { useToast } from '../components/Toast'
// Las mismas opciones, con las mismas palabras, que el resumen de los sábados
// («Tus señales»): una sola lista.
import { CANALES } from '../utils/tusSenales'

export const CANALES_RESUMEN_CARTERA = CANALES

/** «por mail» / «por notificación» / «por mail y notificación». */
export function porDonde(canal) {
  if (canal === 'mail') return 'por mail'
  if (canal === 'push') return 'por notificación'
  if (canal === 'ambos') return 'por mail y notificación'
  return ''
}

export function useResumenCartera() {
  const toast = useToast()
  const [canal, setCanal] = useState(null)        // 'mail' | 'push' | 'ambos' | 'no' | null mientras carga
  const [error, setError] = useState(false)
  // Mientras se guarda, otro toque se IGNORA (no se apagan los botones: un
  // botón apagado pierde el foco del teclado, lo mismo que en «Tus señales»).
  // Sin esto, con dos toques seguidos, si el primero fallaba DESPUÉS de que el
  // segundo se guardó, la vuelta atrás dejaba la pantalla diciendo otra cosa
  // que el servidor.
  const [guardando, setGuardando] = useState(false)
  const guardandoRef = useRef(false)

  const cargar = useCallback(() => api.get('/resumen-cartera/canal')
    .then(d => { setCanal(d?.canal || 'no'); setError(false) })
    // Sin dato NO se inventa el estado: creería que apagó algo que sigue
    // mandando, o al revés. Se avisa y se ofrece reintentar.
    .catch(() => setError(true)), [])

  useEffect(() => { cargar() }, [cargar])

  /** Guarda el canal. Devuelve true si se guardó. */
  const cambiar = useCallback(async (nuevo) => {
    if (guardandoRef.current || nuevo === canal) return false
    const antes = canal
    guardandoRef.current = true
    setGuardando(true)
    setCanal(nuevo)                                 // optimista
    try {
      await api.put('/resumen-cartera/canal', { canal: nuevo })
      toast.push(nuevo === 'no'
        ? 'Resumen de tu cartera apagado'
        : `Listo — te llega ${porDonde(nuevo)} el próximo día hábil a las 18:30`)
      return true
    } catch (e) {
      setCanal(antes)                               // revertir
      // En el demo no se guarda (utils/demo.js): lo dice así, y no «probá de nuevo».
      toast.push(e?.demoBlocked ? e.message : 'No se pudo guardar', { type: 'error' })
      return false
    } finally {
      guardandoRef.current = false
      setGuardando(false)
    }
  }, [canal, toast])

  return {
    cargado: canal != null,
    canal: canal || 'no',
    prendido: canal != null && canal !== 'no',
    guardando, error, cargar, cambiar,
  }
}
