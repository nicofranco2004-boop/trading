// ¿Es el asesor EN SU PROPIO NIVEL (sin haber entrado a un cliente)? La regla
// es la del menú (utils/navegacion.js, menuVisible → atOwnLevel): este hook sólo
// la lee con el usuario y el cliente abierto, para las pantallas de Análisis de
// mercado que el asesor ve desde el 02/12/2026 y que adentro hablan de «tu
// cartera» (el asesor en su nivel no tiene una: «lo que tenés» es lo que tienen
// sus clientes).
import { useAuth } from '../contexts/AuthContext'
import { useAdvisorContext } from '../contexts/AdvisorContext'
import { menuVisible } from '../utils/navegacion'

export function useAsesorEnSuNivel() {
  // Sin sesión (o fuera del proveedor, como en las pruebas de una pieza
  // suelta) no hay asesor: la pantalla de siempre.
  const user = useAuth()?.user
  const clientCtx = useAdvisorContext()?.clientCtx
  return menuVisible({ user, clientCtx }).atOwnLevel
}
