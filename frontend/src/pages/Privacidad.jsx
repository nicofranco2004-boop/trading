// Privacidad — política de privacidad y manejo de datos personales.
// ════════════════════════════════════════════════════════════════════════════
// Página pública accesible sin login. Linkeada desde el footer de Landing,
// desde Terminos.jsx y desde Planes.jsx. Describe qué datos maneja Rendi, para
// qué, con quién se comparten, cómo se protegen y cómo ejercer tus derechos.
// Sujeto a ley argentina (Ley 25.326 de Protección de Datos Personales).
//
// IMPORTANTE: este texto NO sustituye asesoría legal. Si Rendi crece
// significativamente, conviene que un abogado lo revise. Mientras tanto es la
// mejor versión que podemos sostener honestamente sobre cómo funciona Rendi hoy.

import { Link } from 'react-router-dom'
import CabeceraPublica from '../components/CabeceraPublica'
import PageMeta from '../components/PageMeta'

// La fecha de esta versión se escribe UNA vez: la usan el renglón «Última
// actualización» y la descripción para Google. Eran dos textos a mano y
// nada impedía que se actualizara uno solo.
const ACTUALIZACION = '2 de diciembre de 2026'
const MES_ACTUALIZACION = ACTUALIZACION.replace(/^\d+ de /, '')  // «4 de octubre de 2026» → «octubre de 2026»

export default function Privacidad() {
  return (
    <div className="min-h-screen bg-bg-0 text-ink-0">
      <PageMeta
        title="Política de Privacidad — Rendi"
        description={`Política de privacidad de Rendi: qué datos guardamos, para qué, con quién los compartimos y tus derechos (Ley 25.326). Actualizada en ${MES_ACTUALIZACION}.`}
        canonical="/privacidad"
      />

      {/* Header simple — logo + link a planes */}
      {/* Encabezado público: sólo sin sesión (con sesión la página se ve
          adentro de la app, con su menú). */}
      <CabeceraPublica>
        <Link to="/planes" className="text-sm text-ink-2 hover:text-ink-0">Volver a planes →</Link>
      </CabeceraPublica>

      <main className="max-w-3xl mx-auto px-6 py-12 prose-rendi">
        <p className="text-[12.5px] text-ink-2 mb-2 font-medium">Legal</p>
        <h1 className="text-3xl font-semibold tracking-tight mb-1">Política de Privacidad</h1>
        <p className="text-sm text-ink-3 mb-10">Última actualización: {ACTUALIZACION}</p>

        {/* Resumen prominente */}
        <div className="border border-data-violet/40 bg-data-violet/[0.06] rounded-lg p-5 mb-10">
          <p className="text-[12px] text-data-violet mb-1.5 font-medium">Resumen rápido</p>
          <ul className="text-sm text-ink-1 leading-relaxed space-y-1.5 list-disc pl-5 [&_li]:marker:text-data-violet">
            <li>Guardamos solo lo que vos cargás (operaciones, posiciones, plazos fijos, entradas mensuales) más tu email y nombre.</li>
            <li>No tenemos acceso a tu dinero ni a tus cuentas: no hay integración bancaria. Vos cargás los datos manualmente o por CSV.</li>
            <li>Si nos pedís ayuda o nos reportás un error (vos o el asesor que lleva tu cartera), alguien del equipo de Rendi puede revisar los datos de tu cuenta: sólo lo necesario para resolverlo (ver la sección 3).</li>
            <li>No vendemos ni alquilamos tus datos, y los de tu cartera (montos, cantidades, operaciones) no se usan para publicidad. Para medir las visitas y nuestros anuncios usamos Google Analytics y el píxel de Meta (ver la sección 7).</li>
            <li>El pago lo procesa Rebill: nunca almacenamos datos de tu tarjeta o medio de pago.</li>
            <li>Mervall-E AI usa Claude (Anthropic) para pensar la respuesta y OpenAI para leerla en voz alta: la lectura viene activada y la apagás con el botón del parlante. Ninguno de los dos entrena sus modelos con tus datos.</li>
            <li>Si le hablás a Mervall-E AI con el micrófono, ese audio va a OpenAI para convertirse en texto. Nosotros no lo guardamos en ningún lado, y el micrófono sólo se prende cuando vos lo tocás. OpenAI lo retiene hasta 30 días para controlar abusos y después lo borra.</li>
            <li>Si conectás tu WhatsApp (plan Pro, se activa a mano desde Configuración), tus mensajes y las respuestas de Mervall-E AI pasan por los servidores de WhatsApp, que es de Meta: Meta puede ver ese contenido, como en cualquier chat con una empresa. Guardamos esa conversación para que Rendi recuerde lo que venían hablando; lo de más de 30 días se borra solo, y al desconectar el número se borra todo.</li>
            <li>Podés acceder, rectificar o eliminar tus datos en cualquier momento escribiéndonos.</li>
            <li>Sujeto a la Ley 25.326 (Protección de Datos Personales, Argentina).</li>
          </ul>
        </div>

        <Section title="1. Introducción y responsable del tratamiento">
          <p>
            Rendi es una herramienta web de seguimiento de portafolio de inversiones,
            operada por un equipo individual con domicilio en la República Argentina. El
            servicio se accede en <Code>rendi.finance</Code>. Esta Política de Privacidad
            explica qué datos personales tratamos cuando usás Rendi, con qué finalidad,
            sobre qué base legal, con quién los compartimos y qué derechos tenés sobre ellos.
          </p>
          <p>
            El responsable del tratamiento de tus datos es el equipo que opera Rendi. Para
            cualquier cuestión vinculada a privacidad o al ejercicio de tus derechos,
            podés contactarnos en{' '}
            <a href="mailto:soporte@rendi.finance" className="text-data-violet hover:underline">
              soporte@rendi.finance
            </a>.
          </p>
          <p>
            <strong className="text-ink-0">Alcance.</strong> Esta política aplica a todo el
            tratamiento de datos que hacemos en el marco de Rendi: la creación y uso de tu
            cuenta, los datos de cartera que cargás, Mervall-E AI y nuestras comunicaciones
            con vos. No cubre los sitios o servicios de terceros que puedas visitar desde
            enlaces dentro de la app, que se rigen por sus propias políticas. El uso del
            servicio se complementa con nuestros{' '}
            <Link to="/terminos" className="text-data-violet hover:underline">Términos y Condiciones</Link>.
          </p>
          <p>
            <strong className="text-ink-0">Qué es y qué no es Rendi.</strong> Rendi es una
            herramienta informativa y de seguimiento. <strong className="text-ink-0">No
            es un broker, no es un asesor financiero y no tiene acceso a tu dinero ni
            integración bancaria.</strong> No ejecutamos operaciones ni custodiamos fondos.
            Vos cargás tus datos de forma manual o importándolos por CSV.
          </p>
        </Section>

        <Section title="2. Qué datos personales recolectamos">
          <p><strong className="text-ink-0">Datos de cuenta:</strong></p>
          <ul>
            <li>Email, con el que creás y accedés a tu cuenta.</li>
            <li>Nombre (opcional, para mostrar en la interfaz).</li>
            <li>
              Contraseña, que nunca almacenamos en texto plano: la guardamos como un hash
              generado con <Code>bcrypt</Code>.
            </li>
          </ul>
          <p className="mt-4"><strong className="text-ink-0">Datos de cartera que vos cargás:</strong></p>
          <ul>
            <li>Posiciones de inversión (broker, ticker, cantidad, precio de compra).</li>
            <li>Operaciones (compras, ventas, dividendos, depósitos, retiros).</li>
            <li>Plazos fijos (capital, tasa, fechas de alta y vencimiento, cobros).</li>
            <li>Entradas mensuales (cash flow por broker).</li>
            <li>Perfil de inversor, si completás el cuestionario opcional (horizonte, tolerancia al riesgo).</li>
            <li>Hechos persistentes que le aclarás a Mervall-E AI para mejorar sus respuestas.</li>
          </ul>
          <p className="mt-4"><strong className="text-ink-0">Datos de uso y técnicos que se generan automáticamente:</strong></p>
          <ul>
            <li>Tu dirección IP (para rate limiting, seguridad y debugging).</li>
            <li>Tipo de dispositivo y navegador (User-Agent: Safari, Chrome, etc.).</li>
            <li>Logs de actividad: timestamps de login, creación de cuenta y eventos del sistema.</li>
            <li>Logs de errores (sin información personal sensible).</li>
            <li>De qué red, sitio o campaña llegaste cuando creás la cuenta, si tu navegador lo informa (por ejemplo «X», «Instagram», «ChatGPT» o el código del link de un post), para saber qué canales traen gente. Sólo el nombre, y sólo si es uno conocido: nunca la dirección de la página de donde venías ni lo que buscaste.</li>
            <li>Lo que registran Google Analytics y el píxel de Meta cuando visitás rendi.finance: qué páginas ves (sin los datos de tu cuenta), desde qué tipo de dispositivo y si te registraste. Ver las secciones 5 y 7.</li>
          </ul>
          <p className="mt-4"><strong className="text-ink-0">Datos de pago (procesados por Rebill):</strong></p>
          <p>
            Cuando contratás un plan pago, el cobro lo procesa{' '}
            <strong className="text-ink-0">Rebill</strong>, un tercero especializado en
            pagos. <strong className="text-ink-0">Rendi NO almacena los datos de tu
            tarjeta ni de tu medio de pago.</strong> Esos datos los recibe y resguarda
            Rebill directamente. Nosotros solo conservamos información mínima de tu
            suscripción (plan, estado, fechas y montos) para prestarte el servicio.
          </p>
          <p className="mt-4"><strong className="text-ink-0">Comunicaciones que nos enviás:</strong></p>
          <p>
            Si nos escribís por email o WhatsApp, conservamos el contenido de esos mensajes
            y los datos de contacto asociados para responderte y dar seguimiento a tu consulta.
          </p>
          <p className="mt-4"><strong className="text-ink-0">Lo que NO recolectamos:</strong></p>
          <ul>
            <li>Datos de tarjetas o cuentas bancarias (los maneja Rebill, no nosotros).</li>
            <li>Credenciales de tus brokers (nunca te pedimos las contraseñas de Cocos, IOL, etc.).</li>
            <li>Categorías especiales de datos (salud, ideología política, religión, orientación, etc.).</li>
          </ul>
        </Section>

        <Section title="3. Cómo y para qué usamos tus datos">
          <p>
            Tratamos tus datos con las siguientes finalidades, cada una apoyada en una base
            legal específica:
          </p>
          <ul>
            <li>
              <strong className="text-ink-0">Prestar el servicio (ejecución del contrato).</strong>{' '}
              Para que Rendi funcione: calcular P&amp;L, mostrar tus dashboards, generar
              reportes, aplicar el criterio FIFO al vender y mantener tu cartera. Sin estos
              datos no podemos darte el servicio que contrataste.
            </li>
            <li>
              <strong className="text-ink-0">Gestionar tu cuenta y autenticarte (ejecución del contrato).</strong>{' '}
              Para registrarte, identificarte de forma segura y administrar tu suscripción.
            </li>
            <li>
              <strong className="text-ink-0">Responder con Mervall-E AI (consentimiento).</strong>{' '}
              Cuando le hacés una consulta a Mervall-E AI, enviamos un snapshot de tu cartera
              a Anthropic (Claude) para que pueda responderte con contexto. Como la lectura en
              voz alta viene activada, además enviamos a OpenAI el texto de un resumen de la
              respuesta, que lo convierte en audio, salvo que la apagues con el botón del
              parlante; y si elegís dictarle la pregunta en vez de escribirla, enviamos a
              OpenAI la grabación para convertirla en texto. Lo hacemos porque vos elegís usar
              Mervall-E AI, y la voz la podés apagar cuando quieras. Ver la sección 4 para el detalle.
            </li>
            <li>
              <strong className="text-ink-0">Comunicación transaccional (ejecución del contrato).</strong>{' '}
              Para enviarte emails operativos: bienvenida, recibo de pago, recordatorio de
              vencimiento de un plazo fijo o de tu suscripción, y alertas relevantes.
            </li>
            <li>
              <strong className="text-ink-0">Comunicaciones promocionales (con baja en un click).</strong>{' '}
              De vez en cuando te podemos escribir con novedades de Rendi, pruebas gratis o
              regalos de plan. Cada uno de esos emails trae al pie un link para dejar de
              recibirlos, y también podés pedirlo escribiendo a soporte@rendi.finance.
              Darte de baja no cambia los emails de tu cuenta (códigos de acceso, recibos y
              las alertas que configuraste).
            </li>
            <li>
              <strong className="text-ink-0">Seguridad y prevención de abuso (interés legítimo).</strong>{' '}
              Para aplicar rate limiting, detectar fraude o uso abusivo y mantener la
              integridad del servicio para todos.
            </li>
            <li>
              <strong className="text-ink-0">Ayudarte y corregir errores en tu cuenta (ejecución del contrato).</strong>{' '}
              Cuando nos escribís por un problema —vos, o el asesor que administra tu cartera
              en Rendi—, o cuando encontramos un error de Rendi que afecta tu cuenta, una
              persona del equipo puede revisar los datos de esa cuenta para encontrar la
              causa: sólo los que hacen falta para resolverlo. Si el error es nuestro,
              corregimos tus datos para que vuelvan a estar bien. Para ese análisis podemos
              ayudarnos con Claude, la inteligencia artificial de Anthropic, que procesa
              esos datos por cuenta nuestra.
            </li>
            <li>
              <strong className="text-ink-0">Mantener y mejorar el producto (interés legítimo).</strong>{' '}
              Para entender patrones de uso de forma agregada —cuántos usan cada parte de
              Rendi, no qué hace cada persona— y encontrar errores que afectan a muchas
              cuentas a la vez.
            </li>
            <li>
              <strong className="text-ink-0">Medir las visitas y nuestros anuncios (interés legítimo).</strong>{' '}
              Para saber cuánta gente entra, de dónde llega y si nuestros anuncios en Facebook e
              Instagram traen registros, usamos Google Analytics y el píxel de Meta, y le pedimos
              a Meta que les muestre anuncios de Rendi a quienes ya visitaron el sitio o ya tienen
              cuenta. Nunca con los datos de tu cartera. Podés oponerte: ver las secciones 5 y 7.
            </li>
            <li>
              <strong className="text-ink-0">Cumplir obligaciones legales.</strong> Cuando
              una norma aplicable nos obligue a conservar o aportar cierta información.
            </li>
          </ul>
        </Section>

        <Section title="4. Mervall-E AI: procesamiento por Anthropic y OpenAI">
          <p>
            Rendi ofrece <strong className="text-ink-0">Mervall-E AI</strong>, un asistente que usa Claude,
            el modelo de inteligencia artificial de{' '}
            <strong className="text-ink-0">Anthropic</strong>, para responder preguntas
            sobre tu cartera.
          </p>
          <ul>
            <li>
              <strong className="text-ink-0">Qué se envía.</strong> Cuando le hacés una
              consulta, enviamos a Anthropic un snapshot de los datos de tu cartera
              relevantes para la pregunta, junto con tu consulta. Es un procesamiento que
              ocurre dentro de tu sesión, para generar la respuesta que ves.
            </li>
            <li>
              <strong className="text-ink-0">Anthropic NO entrena con tus datos.</strong>{' '}
              Según la política comercial de Anthropic, los datos que se le envían a través
              de su API no se utilizan para entrenar sus modelos. Podés consultar su política en{' '}
              <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">anthropic.com/legal/privacy</a>.
            </li>
            <li>
              <strong className="text-ink-0">La lectura en voz alta.</strong> Mervall-E AI te lee
              la respuesta en voz alta: viene activada, y con el botón del parlante la apagás o
              la volvés a prender cuando quieras (en el plan Free no arranca sola: la iniciás
              vos). Pensar la respuesta la sigue
              haciendo Claude; para convertirla en audio enviamos a{' '}
              <strong className="text-ink-0">OpenAI</strong> únicamente el{' '}
              <strong className="text-ink-0">texto de ese resumen hablado</strong> — tres
              oraciones con los montos redondeados. Para esta función no le enviamos tu
              snapshot, ni tu email, ni ningún otro dato de tu cuenta. Con el parlante
              apagado, a OpenAI no le llega nada de tus respuestas.
            </li>
            <li>
              <strong className="text-ink-0">Si le hablás con el micrófono.</strong> Podés
              dictarle la pregunta a Mervall-E AI en vez de escribirla. Cuando tocás el
              micrófono, el navegador te pide permiso por su cuenta —nosotros no podemos
              prenderlo sin eso— y se graban como máximo{' '}
              <strong className="text-ink-0">30 segundos</strong>. Esa grabación se envía a{' '}
              <strong className="text-ink-0">OpenAI</strong>, que la convierte en texto.
              Tres cosas sobre eso, porque es tu voz:
              <ul className="mt-1.5 space-y-1.5">
                <li>
                  <strong className="text-ink-0">No guardamos el audio.</strong> Entra,
                  se envía, vuelve como texto y se descarta. No queda en nuestros
                  servidores ni en tu historial: de lo que dijiste sólo queda el texto,
                  y sólo si vos lo mandás.
                </li>
                <li>
                  <strong className="text-ink-0">Va con una ayuda de vocabulario.</strong>{' '}
                  Junto con el audio enviamos una lista corta con los{' '}
                  <strong className="text-ink-0">códigos y nombres de los activos que
                  tenés y los nombres de tus brokers</strong>, para que reconozca «AL30» o
                  «Balanz» y no los escriba mal. Son sólo esos nombres: no van montos, ni
                  cantidades, ni tu email, ni el resto de tu cartera.
                </li>
                <li>
                  <strong className="text-ink-0">Lo dictado no se envía solo.</strong> El
                  texto aparece en el cuadro para que lo leas y lo corrijas; la consulta
                  se manda cuando vos lo decidís.
                </li>
              </ul>
            </li>
            <li>
              <strong className="text-ink-0">OpenAI NO entrena con tus datos.</strong>{' '}
              Según la política de OpenAI para su API, el contenido que se le envía por esa
              vía no se usa para entrenar ni mejorar sus modelos. Podés consultar su política en{' '}
              <a href="https://openai.com/policies/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">openai.com/policies/privacy-policy</a>.
            </li>
            <li>
              {/* 🔴 LO QUE FALTABA DECIR. Nosotros no guardamos el audio ni el
                  texto, y eso ya estaba arriba — pero un lector podía inferir
                  que entonces desaparece del todo, y no es así: OpenAI lo
                  retiene un tiempo para controlar abusos. Ninguna frase de esta
                  página era falsa sin esto; la que faltaba era ésta. */}
              <strong className="text-ink-0">Pero OpenAI sí lo guarda un tiempo.</strong>{' '}
              Que nosotros no guardemos nada no quiere decir que desaparezca en el acto.
              Según la política de OpenAI para su API, lo que se le envía —el audio de tu
              dictado y el texto que Rendi le manda para leerte— queda hasta{' '}
              <strong className="text-ink-0">30 días</strong> en sus sistemas para detectar
              usos abusivos, y después se borra. Durante ese tiempo puede ser revisado por
              su personal autorizado si hay sospecha de abuso. No lo usan para entrenar.
            </li>
            <li>
              <strong className="text-ink-0">Para qué sirve y para qué no.</strong> Las
              respuestas de Mervall-E AI son informativas y pueden contener errores: es una
              herramienta probabilística, no asesoramiento financiero. Las decisiones de
              inversión son tuyas y a tu propio riesgo (ver{' '}
              <Link to="/terminos" className="text-data-violet hover:underline">Términos y Condiciones</Link>).
            </li>
          </ul>
        </Section>

        <Section title="5. Con quién compartimos y qué NO hacemos">
          <p>
            Para prestar el servicio trabajamos con proveedores (encargados del tratamiento)
            que procesan datos por cuenta y según nuestras instrucciones. Compartimos solo
            el mínimo dato necesario para cada función:
          </p>
          <ul>
            <li>
              <strong className="text-ink-0">Railway (hosting del backend).</strong>{' '}
              Corre la lógica del servidor.
            </li>
            <li>
              <strong className="text-ink-0">Supabase (base de datos).</strong>{' '}
              Almacena la base de datos con tu cuenta y tu cartera, en servidores de Amazon
              Web Services en Estados Unidos. Política:{' '}
              <a href="https://supabase.com/privacy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">supabase.com/privacy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Vercel (hosting del frontend).</strong>{' '}
              Sirve la interfaz web de Rendi.
            </li>
            <li>
              <strong className="text-ink-0">Anthropic (Mervall-E AI).</strong> Recibe el
              snapshot de tu cartera y tu consulta cuando usás Mervall-E AI. Política:{' '}
              <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">anthropic.com/legal/privacy</a>.
            </li>
            <li>
              <strong className="text-ink-0">OpenAI (la voz y el micrófono de Mervall-E AI).</strong>{' '}
              Recibe el texto del resumen hablado cuando Mervall-E AI te lee una respuesta (viene
              activado; lo apagás con el botón del parlante), y la grabación —más los códigos
              y nombres de los activos que tenés y los nombres de tus brokers, como ayuda de
              vocabulario— cuando le dictás una pregunta. El audio no lo guardamos nosotros.
              Política:{' '}
              <a href="https://openai.com/policies/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">openai.com/policies/privacy-policy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Meta Platforms (WhatsApp, el bot de Rendi).</strong>{' '}
              Sólo si conectás tu WhatsApp desde Configuración (plan Pro). Meta recibe y entrega
              los mensajes que le escribís a Rendi y las respuestas de Mervall-E AI —que pueden
              incluir el valor de tu cartera y las operaciones que le dictás—, además de tu
              número de teléfono. Nosotros guardamos tu número mientras el WhatsApp esté
              conectado y la conversación de los últimos 30 días (lo anterior se borra solo);
              al desconectarlo se borra todo. Política:{' '}
              <a href="https://www.facebook.com/privacy/policy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">facebook.com/privacy/policy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Resend (envío de emails).</strong>{' '}
              Recibe tu email y el contenido del mensaje para entregártelo. Política:{' '}
              <a href="https://resend.com/legal/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">resend.com/legal/privacy-policy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Rebill (procesamiento de pagos).</strong>{' '}
              Recibe los datos necesarios para procesar tu pago. Como aclaramos, Rendi no
              almacena los datos de tu tarjeta: los maneja Rebill. Política:{' '}
              {/* rebill.com/legal/privacy daba 404 (auditoría 16/11/2026). Ésta es
                  la que enlazan los propios términos de Rebill para usuarios
                  (rebill.com/politica-de-privacidad redirige acá). La lista de
                  direcciones comprobadas vive en __guards__/contenido-publico.test.jsx. */}
              <a href="https://www.rebill.com/es/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">rebill.com/es/privacy-policy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Google (Google Analytics).</strong>{' '}
              Cuenta las visitas a rendi.finance: qué páginas se ven (también la de un activo,
              como <Code>/activo/AAPL</Code>, sin montos ni cantidades), de qué sitio o campaña
              llegaste, el tipo de dispositivo y algunos pasos (por ejemplo, que te registraste o
              que usaste Mervall-E AI). No le mandamos tu email, tu nombre, tu número de cuenta ni
              ningún monto, y de una página con datos tuyos o con un enlace privado (como un
              informe compartido) no recibe esa parte de la dirección. Lo tenemos configurado sin
              las funciones de Google para personalizar anuncios. Política:{' '}
              <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">policies.google.com/privacy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Meta (el píxel y las listas para anuncios de Facebook e Instagram).</strong>{' '}
              El píxel de Meta le avisa a Meta que visitaste rendi.finance y si empezaste o
              completaste el registro, para medir si nuestros anuncios funcionan y para mostrarles
              anuncios de Rendi a quienes ya entraron. No se activa en las páginas con datos tuyos.
              Si en ese navegador tenés abierta tu cuenta de Facebook o Instagram, Meta puede
              asociar la visita a esa cuenta. Además, podemos pasarle a Meta una lista con el email
              y el nombre de quienes tienen cuenta en Rendi, para mostrarles anuncios de Rendi (por
              ejemplo, para invitarlos a volver) o para no mostrárselos: Meta la recibe cifrada y,
              según sus términos, la usa sólo para encontrar esas cuentas y después la borra. No
              van en esa lista los clientes que dio de alta un asesor ni quienes se dieron de baja
              de los emails promocionales; si no querés estar, date de baja con el link de
              cualquiera de esos emails o escribinos. Política:{' '}
              <a href="https://www.facebook.com/privacy/policy" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">facebook.com/privacy/policy</a>.
            </li>
            <li>
              <strong className="text-ink-0">Fuentes de datos de mercado.</strong> Para
              mostrar precios y contexto, consultamos servicios externos como Yahoo Finance,
              dolarapi.com, BCRA, data912.com, ArgentinaDatos, CAFCI y Google News. A estas
              fuentes les pedimos datos de mercado públicos; <strong className="text-ink-0">no
              les enviamos tus datos personales ni de cartera</strong>.
            </li>
          </ul>
          <p className="mt-4">
            Cuando un encargado lo permite, suscribimos acuerdos que lo obligan a tratar tus
            datos solo según nuestras instrucciones y con medidas de seguridad adecuadas.
          </p>
          <p className="mt-4"><strong className="text-ink-0">Lo que NO hacemos:</strong></p>
          <ul>
            <li>NO vendemos ni alquilamos tus datos.</li>
            <li>
              NO usamos los datos de tu cartera para publicidad, y a Google y a Meta no les
              mandamos montos, cantidades ni operaciones.
            </li>
            <li>
              NO compartimos tu información con tu broker, ARCA (ex AFIP) ni ningún ente
              regulatorio, salvo orden judicial o requerimiento legal válido al que estemos
              obligados a responder.
            </li>
          </ul>
        </Section>

        <Section title="6. Transferencias internacionales de datos">
          <p>
            Algunos de nuestros proveedores (por ejemplo, los de hosting, IA o emails, y Google
            y Meta, que miden las visitas y los anuncios, y WhatsApp si lo conectás)
            operan servidores ubicados fuera de la República Argentina. Esto implica que,
            para prestarte el servicio, ciertos datos pueden transferirse y procesarse en
            otros países.
          </p>
          <p>
            En esos casos buscamos que la transferencia se apoye en resguardos contractuales
            con cada proveedor que los obliguen a proteger tus datos con estándares
            adecuados y a tratarlos únicamente según nuestras instrucciones, en línea con la
            normativa argentina de protección de datos personales.
          </p>
        </Section>

        <Section title="7. Cookies y tecnologías de seguimiento">
          <p><strong className="text-ink-0">Para que Rendi funcione</strong> usamos:</p>
          <ul>
            <li>
              <strong className="text-ink-0">Cookie de sesión HttpOnly</strong> — mantiene
              tu login activo. Es necesaria para que la app funcione y no es accesible
              desde JavaScript.
            </li>
            <li>
              <strong className="text-ink-0">Preferencias guardadas en tu navegador</strong> —
              por ejemplo, si elegís el modo claro u oscuro o la moneda en que mirás tu cartera.
            </li>
            <li>
              <strong className="text-ink-0">De dónde llegaste</strong> — si llegaste a Rendi
              desde una red, un sitio o el link de un post, tu navegador lo recuerda (sólo el
              nombre) hasta 30 días o hasta que creás la cuenta, para contarlo en ese momento
              (ver la sección 2).
            </li>
          </ul>
          <p className="mt-4">
            <strong className="text-ink-0">Para medir las visitas y nuestros anuncios</strong>,
            sólo en <Code>rendi.finance</Code>, usamos dos herramientas de terceros que guardan
            sus propias cookies:
          </p>
          <ul>
            <li>
              <strong className="text-ink-0">Google Analytics</strong> — cuenta las visitas y
              algunos pasos (por ejemplo, que te registraste). Guarda cookies como{' '}
              <Code>_ga</Code>. Lo tenemos configurado sin las funciones de Google para
              personalizar anuncios.
            </li>
            <li>
              <strong className="text-ink-0">Píxel de Meta</strong> — le avisa a Meta de las
              visitas y del registro, para medir nuestros anuncios en Facebook e Instagram y
              mostrarles anuncios de Rendi a quienes ya visitaron el sitio. Guarda la cookie{' '}
              <Code>_fbp</Code> y usa la marca que Facebook e Instagram le agregan a sus links.
            </li>
          </ul>
          <p>
            A ninguna de las dos le mandamos tu email, tu nombre, tu número de cuenta ni los
            montos o las operaciones de tu cartera. En las páginas con datos tuyos o con un
            enlace privado (como un informe compartido), Google no recibe esa parte de la
            dirección y el píxel de Meta no se activa. Qué recibe cada una está en la sección 5.
          </p>
          {/* Clarity se carga sólo con VITE_CLARITY_ID puesta (utils/clarity.js): por
              eso «podemos usar» y no entra en las «dos herramientas» de arriba. Si
              cambia lo que graba o dónde, cambia esta frase. */}
          <p>
            En las páginas públicas (la portada, el demo, el registro) también podemos usar{' '}
            <strong className="text-ink-0">Microsoft Clarity</strong>, que graba cómo se recorre
            el sitio (clics, desplazamiento y lo que se ve en la pantalla) para encontrar lo que
            confunde y mejorar las páginas; no graba si tenés tu cuenta abierta en ese navegador
            ni en las páginas con datos tuyos, y guarda cookies como <Code>_clck</Code> y{' '}
            <Code>_clsk</Code>.
          </p>
          <p className="mt-4"><strong className="text-ink-0">Cómo evitarlas.</strong> Rendi funciona igual sin ellas:</p>
          <ul>
            <li>Bloqueá las cookies de terceros o usá un bloqueador de contenido en tu navegador.</li>
            <li>
              Para Google Analytics, Google ofrece un complemento de inhabilitación:{' '}
              <a href="https://tools.google.com/dlpage/gaoptout" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">tools.google.com/dlpage/gaoptout</a>.
            </li>
            <li>
              Para Meta, en tu cuenta de Facebook o Instagram (Centro de cuentas → «Tu actividad
              fuera de las tecnologías de Meta») podés desconectar lo que los sitios le cuentan.
            </li>
          </ul>
          <p>
            Hoy no mostramos un aviso para aceptar o rechazar estas cookies al entrar: si no las
            querés, podés evitarlas de las formas de arriba.
          </p>
        </Section>

        <Section title="8. Seguridad de la información">
          <p>
            Aplicamos medidas técnicas y organizativas razonables para proteger tus datos.
            Ningún sistema es 100% infalible, pero estos son los resguardos que mantenemos hoy:
          </p>
          <ul>
            <li>HTTPS para cifrar la información en tránsito entre tu dispositivo y Rendi.</li>
            <li>Cookies de sesión HttpOnly, no accesibles desde JavaScript.</li>
            <li>Contraseñas guardadas como hash con <Code>bcrypt</Code>, nunca en texto plano.</li>
            <li>Backups de la base de datos.</li>
            <li>Acceso a los sistemas de producción restringido al equipo de Rendi.</li>
          </ul>
          <p>
            En caso de un incidente de seguridad que afecte tus datos personales, te
            notificaremos por email y daremos aviso a la autoridad de control cuando
            corresponda, según la normativa aplicable.
          </p>
        </Section>

        <Section title="9. Conservación de los datos">
          <p>
            Conservamos tus datos <strong className="text-ink-0">mientras tengas una cuenta
            activa</strong> en Rendi, para que puedas seguir usando el servicio. Si cancelás
            una suscripción paga, o si termina tu prueba gratuita y todavía no elegiste un plan,
            tus datos siguen guardados en tu cuenta: si tenías el plan Free, la cuenta vuelve a
            él; si no, queda en pausa hasta que elijas un plan. En ningún caso los borramos por
            eso.
          </p>
          <p>
            Cuando dejás de necesitar el servicio y solicitás la baja, eliminamos tu cuenta y
            tus datos asociados (ver la sección 13). Podemos conservar cierta información por
            el tiempo necesario para cumplir obligaciones legales, resolver disputas o hacer
            valer nuestros acuerdos; una vez vencidos esos plazos, la eliminamos o anonimizamos.
          </p>
        </Section>

        <Section title="10. Tus derechos como titular de datos (Ley 25.326)">
          <p>
            La Ley 25.326 de Protección de Datos Personales te reconoce, como titular de los
            datos, los siguientes derechos:
          </p>
          <ul>
            <li><strong className="text-ink-0">Acceso</strong> — saber qué datos tuyos tratamos y obtener información sobre ese tratamiento.</li>
            <li><strong className="text-ink-0">Rectificación</strong> — corregir datos inexactos o erróneos.</li>
            <li><strong className="text-ink-0">Actualización</strong> — mantener tus datos al día.</li>
            <li><strong className="text-ink-0">Supresión o cancelación</strong> — pedir que eliminemos tus datos cuando corresponda.</li>
          </ul>
          <p>
            Para ejercer cualquiera de estos derechos, escribinos a{' '}
            <a href="mailto:soporte@rendi.finance" className="text-data-violet hover:underline">
              soporte@rendi.finance
            </a>{' '}
            indicando el derecho que querés ejercer. Te respondemos dentro de los plazos
            previstos por la normativa: como referencia, los pedidos de acceso se contestan
            dentro de los 10 días corridos y los de rectificación, actualización o supresión
            dentro de los 5 días hábiles. Si necesitamos verificar tu identidad antes de
            actuar sobre los datos, te lo pediremos.
          </p>
          <p>
            <strong className="text-ink-0">Autoridad de control.</strong> La autoridad de
            aplicación en Argentina es la{' '}
            <strong className="text-ink-0">Agencia de Acceso a la Información Pública (AAIP)</strong>.
            Si considerás que no respetamos tus derechos, podés presentar un reclamo
            directamente ante ella.
          </p>
        </Section>

        <Section title="11. Datos de menores">
          <p>
            Rendi está dirigido a personas <strong className="text-ink-0">mayores de 18
            años</strong>. No recolectamos a sabiendas datos de menores de edad. Si tomamos
            conocimiento de que un menor creó una cuenta sin la debida autorización,
            procederemos a eliminarla.
          </p>
          <p>
            Si sos madre, padre o tutor y creés que un menor a tu cargo usó Rendi,
            escribinos a{' '}
            <a href="mailto:soporte@rendi.finance" className="text-data-violet hover:underline">
              soporte@rendi.finance
            </a>{' '}
            y resolvemos la baja.
          </p>
        </Section>

        <Section title="12. Datos financieros y de cartera">
          <p>
            Los datos de tu cartera (posiciones, operaciones, plazos fijos, entradas
            mensuales y los cálculos derivados) son <strong className="text-ink-0">sensibles
            por su naturaleza</strong>: reflejan tu situación patrimonial. Por eso los
            tratamos con especial cuidado.
          </p>
          <p>
            Los usamos <strong className="text-ink-0">exclusivamente para prestarte el
            servicio</strong>: mostrarte tu portafolio, calcular resultados, generar reportes
            y alimentar a Mervall-E AI cuando se lo pedís. No los vendemos, no los usamos para
            publicidad ni los compartimos con tu broker, ARCA (ex AFIP) ni reguladores, salvo
            orden judicial. Vos mantenés la propiedad de tu información y podés exportarla o
            pedir su eliminación cuando quieras.
          </p>
        </Section>

        <Section title="13. Eliminación de cuenta y datos">
          <p>
            Podés solicitar la <strong className="text-ink-0">baja total de tu cuenta y la
            eliminación de tus datos</strong> en cualquier momento, escribiéndonos a{' '}
            <a href="mailto:soporte@rendi.finance" className="text-data-violet hover:underline">
              soporte@rendi.finance
            </a>{' '}
            con el asunto "Eliminación de cuenta".
          </p>
          <p>
            Procesamos la baja y eliminamos de forma permanente tu cuenta y los datos
            asociados en un plazo razonable, en general dentro de los 30 días. Solo
            conservamos lo que una obligación legal nos exija mantener, por el tiempo
            estrictamente necesario, tras lo cual también se elimina o anonimiza.
          </p>
        </Section>

        <Section title="14. Cambios a esta política">
          <p>
            Podemos actualizar esta política para reflejar cambios en el servicio o en la
            normativa aplicable. Si hay cambios materiales (qué datos recolectamos, con quién
            los compartimos o tus derechos), te lo comunicaremos por email con una antelación
            razonable antes de que entren en vigor.
          </p>
          <p>
            La fecha de "Última actualización" al inicio de esta página indica la versión
            vigente. Si seguís usando Rendi después de que un cambio entre en vigor,
            entendemos que tomaste conocimiento de la versión actualizada.
          </p>
        </Section>

        <Section title="15. Contacto y responsable">
          <p>
            El responsable del tratamiento de tus datos es el equipo que opera Rendi, con
            domicilio en la República Argentina. Para cualquier consulta sobre privacidad o
            para ejercer tus derechos, escribinos a{' '}
            <a href="mailto:soporte@rendi.finance" className="text-data-violet hover:underline">
              soporte@rendi.finance
            </a>{' '}
            o contactanos por{' '}
            <a href="https://wa.me/542914373695" target="_blank" rel="noopener noreferrer" className="text-data-violet hover:underline">
              WhatsApp
            </a>.
          </p>
        </Section>

        <div className="mt-16 pt-6 border-t border-line flex items-center justify-between text-xs text-ink-3">
          <Link to="/terminos" className="hover:text-ink-1">← Términos y condiciones</Link>
          <Link to="/reembolso" className="hover:text-ink-1">Política de reembolso →</Link>
        </div>
      </main>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <section className="mb-10">
      <h2 className="text-xl font-semibold text-ink-0 mb-3">{title}</h2>
      <div className="text-sm text-ink-1 leading-relaxed space-y-3 [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ul]:list-disc [&_ul_li]:marker:text-ink-3">
        {children}
      </div>
    </section>
  )
}

function Code({ children }) {
  return (
    <code className="font-mono text-[12px] bg-bg-2 text-ink-0 px-1 py-0.5 rounded">
      {children}
    </code>
  )
}
