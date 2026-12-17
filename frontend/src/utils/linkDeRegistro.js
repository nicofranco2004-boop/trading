// linkDeRegistro — el link al registro que lleva consigo los `utm_*` de la visita.
// ═══════════════════════════════════════════════════════════════════════════
// Quien llega a la portada desde un anuncio trae en la dirección
// `utm_source=meta-anuncios&…&utm_content=C5_…`. El código ya queda anotado al
// abrir la página (utils/origen.js, en main.jsx), pero el navegador de Instagram
// y de Facebook a veces no guarda nada entre una página y la otra. Pasando los
// mismos `utm_*` al registro, el registro sabe igual de qué anuncio vino (su
// título cambia según el anuncio: data/propuesta.js, textoDelRegistro) y el
// panel de /admin lo cuenta para ese anuncio.
//
// Sólo los `utm_*`: nunca `d` (main.jsx ya lo sacó de la dirección), ni `demo`,
// ni la marca de clic (`fbclid`), que identifica el clic de una persona.

const DE_LA_CAMPANA = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']
export const REGISTRO = '/login?mode=register'

// El otro link de las páginas públicas hacia adentro: el demo. Vive acá y no
// en utils/demo.js porque ése trae la cartera de ejemplo entera y la portada no
// la tiene que bajar para tener un link.
//
// Abre en el Dashboard («Estado de la cartera»): la cartera de ejemplo en
// dólares, su ganancia y cómo viene el año contra el mercado, que es lo que
// prometen los anuncios. Hasta diciembre 2026 abría en «/», que con sesión es
// «El mercado hoy»: quien quería ver qué hace Rendi con SU plata veía el
// mercado. Lo usan la portada, el registro, la guía y «Empezar» de la guía.
export const ENTRADA_DEL_DEMO = '/dashboard'
export const LINK_DEL_DEMO = `${ENTRADA_DEL_DEMO}?demo=1`

/** `/login?mode=register` + los `utm_*` que trae `search` (la parte de la dirección después del `?`). */
export function linkDeRegistro(search) {
  let params
  try { params = new URLSearchParams(search || '') } catch { return REGISTRO }
  const destino = new URLSearchParams({ mode: 'register' })
  for (const clave of DE_LA_CAMPANA) {
    const valor = (params.get(clave) || '').trim()
    if (valor) destino.set(clave, valor.slice(0, 120))
  }
  return `/login?${destino.toString()}`
}

/** El de la visita de ahora. Fuera del navegador (el HTML que se escribe antes, prerender) es el link pelado. */
export function linkDeRegistroDeLaVisita() {
  if (typeof window === 'undefined' || !window.location) return REGISTRO
  return linkDeRegistro(window.location.search)
}
