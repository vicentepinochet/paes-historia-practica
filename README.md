# Práctica Historia (PAES)

App web para practicar preguntas tipo PAES de Historia y Ciencias Sociales, por repetición y volumen.
Sitio: https://practica-historia-paes.netlify.app (Netlify despliega solo al hacer push a `main`).

## Estructura

| Archivo | Qué es |
|---|---|
| `index.html` | Marcado de las pantallas |
| `styles.css` | Estilos |
| `app.js` | Lógica: Firebase (cuentas y progreso), modos de práctica, chat |
| `data/questions.json` | **Banco de preguntas** (fuente de verdad) |
| `data/images/` | Imágenes de preguntas, nombradas por `id` |
| `netlify/functions/chat.js` | Chat de dudas con IA (usa `ANTHROPIC_API_KEY` de Netlify) |
| `tools/validate-bank.js` | Validador del banco |
| `tools/serve.js` | Servidor local para probar |
| `tools/extract-bank.js` | Script único que sacó el banco del `index.html` antiguo |

## Reglas del banco

- **El `id` de una pregunta nunca cambia**: el progreso de los usuarios se guarda por `id`.
- **El `code` (ej. `hc7`) es fijo** y va escrito en cada pregunta. Una pregunta nueva toma el siguiente número libre de su eje; no se renumera nada.
- Cada pregunta lleva `fuente` (`DEMRE`, `Propia`, `Preu`, `Variante`).
- Antes de subir cambios al banco: `npm run validate` (debe terminar en "OK: sin errores").

## Probar en local

```
npm run serve
```

Abre http://localhost:8080. El chat con IA no funciona en este modo (necesita las funciones de Netlify).

## Claves

Las claves (Anthropic, Flow, Firebase Admin) van **solo** en las variables de entorno de Netlify o en un `.env` local, que está en `.gitignore`. Nunca en el repo.
