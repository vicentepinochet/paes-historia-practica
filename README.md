# Práctica Historia (PAES)

App web para practicar preguntas tipo PAES de Historia y Ciencias Sociales, por repetición y volumen.
Sitio: https://practica-historia-paes.netlify.app (Netlify despliega solo al hacer push a `main`).

## Estructura

| Ruta | Qué es |
|---|---|
| `public/` | Lo único que se publica en la web: `index.html`, `styles.css`, `app.js`, `img/` |
| `data/questions.json` | **Banco de preguntas** (fuente de verdad). NO se publica: lo entrega `/api/questions` |
| `config/planes.json` | Límites de los planes gratis y premium, y la lista de preguntas gratis |
| `netlify/functions/questions.js` | `GET /api/questions`: banco según el plan del usuario |
| `netlify/functions/chat.js` | `POST /api/chat`: chat con IA (exige sesión + premium, con tope diario) |
| `netlify/functions/flow-*.js` | Pago con Flow: `flow-checkout` crea el cobro, `flow-webhook` recibe la confirmación, `flow-return` trae al alumno de vuelta |
| `netlify/lib/` | Código compartido de las funciones (Firebase Admin, banco, Flow, activación de Premium) |
| `firestore.rules` | Reglas de seguridad de Firestore (se publican a mano en la consola de Firebase) |
| `tools/validate-bank.js` | Validador del banco y del plan gratis |
| `tools/elegir-gratis.js` | Regenera la lista de preguntas gratis |
| `tools/premium.js` | Dar/quitar Premium a mano (pruebas y beta) |
| `tools/serve.js` | Servidor local que imita a Netlify (web + `/api/*`) |

## Planes

- **Gratis:** las preguntas de `config/planes.json → gratis.preguntas` (100 por defecto), con tope de `preguntasPorDia` (20). Sin Simulacro ni chat.
- **Premium:** el banco completo, Simulacro y chat (tope de `chatMensajesPorDia`).
- Quién es premium lo decide **el servidor**: un *custom claim* de Firebase (`premium: true`, `premiumUntil`) que solo se escribe con Firebase Admin. El cliente no puede dárselo.

## Reglas del banco

- **El `id` de una pregunta nunca cambia**: el progreso de los usuarios se guarda por `id`.
- **El `code` (ej. `hc7`) es fijo** y va escrito en cada pregunta. Una pregunta nueva toma el siguiente número libre de su eje.
- Cada pregunta lleva `fuente` (`DEMRE`, `Propia`, `Preu`, `Variante`).
- Antes de subir cambios: `npm run validate` (debe terminar en "OK: sin errores").

## Probar en local

```
npm install
npm run serve
```

Abre http://localhost:8080. Sin claves funciona todo el plan gratis; el chat responde "todavía no está disponible".

## Claves (variables de entorno)

Van **solo** en Netlify (Site configuration → Environment variables) o en un `.env` local (está en `.gitignore`). Nunca en el repo ni en un chat.

| Variable | Para qué |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | JSON de la cuenta de servicio de Firebase (consola de Firebase → Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada). Lo usan el chat y `tools/premium.js` |
| `ANTHROPIC_API_KEY` | Clave de la API de Anthropic para el chat |
| `ANTHROPIC_MODEL` | Opcional. Por defecto `claude-haiku-5-5` |
| `FLOW_API_KEY`, `FLOW_SECRET_KEY` | Claves de Flow (sandbox.flow.cl para pruebas) |
| `FLOW_BASE_URL` | Opcional. Por defecto el sandbox (`https://sandbox.flow.cl/api`) |
| `FLOW_COBROS_REALES` | Debe ser `si` para usar la URL de producción de Flow. Solo después del inicio de actividades |

Dar Premium a mano (con el `.env` local):

```
node --env-file=.env tools/premium.js dar correo@ejemplo.com 30
```
