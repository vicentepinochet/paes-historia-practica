# Ranking y premios: diseño (borrador)

Estado: **acordado con Vicente el 2026-12-12. Implementado en la rama fase5/ranking** (funciona
cuando estén las claves de Firebase). Reglas editables en config/ranking.json. Lo "por definir" lo decide Vicente.

## 1. Puntaje diario (ranking mensual)

- Moderada correcta **+1**, difícil correcta **+1,5**, error **−0,5**.
- Preguntas bonus (todas son difíciles): valen **x2** → correcta **+3**, error **−1**. No gastan el cupo diario del plan gratis.
- No cuentan todas las respuestas del día: el **servidor elige al azar** cuáles cuentan,
  repartidas en todo el día (no las primeras ni las últimas).
  - Plan gratis: cuentan **15** al día.
  - Premium: cuentan **30** al día.
  - Mínimo **5** respuestas para que el día sume. Con menos de 5, el día no cuenta.
- Filtros antitrampa (las respuestas sospechosas no pueden salir elegidas):
  - Respondida menos de 4 segundos después de la anterior (editable en config/ranking.json).
  - Días "demasiado perfectos": 12 o más respuestas, todas correctas y con mediana menor a 8 segundos: ese día no suma.
  - El puntaje lo calcula el servidor. Lo que diga el celular no se cree.
- Puntaje del mes = suma de los días. El ranking se cierra el último día del mes (hora de Chile).

## 2. Racha que cuenta para premios

Un día activa la racha solo si respondes un mínimo de preguntas, y ese mínimo sube con la racha:

| Días de racha | Mínimo de preguntas ese día |
|---|---|
| 1 a 10 | 8 |
| 11 a 20 | 12 |
| 21 a 30 | 16 |
| 31 a 40 | 18 |
| 41 a 50 | 21 |
| 51 o más | 24 (fijo) |

**Decidido (2026-12-12): la racha larga es solo Premium.** El plan gratis tiene tope de 20
preguntas al día, así que su racha llega hasta el **día 40** (mínimo 18). Desde el día 41 se
piden 21 preguntas y la racha sigue solo con Premium. En la app se muestra como incentivo para
pasarse ("Para seguir tu racha desde el día 41 necesitas Premium").

La racha de premios corre por **temporada**: de una PAES a la siguiente (invierno → regular).

## 3. Premios

| Premio | A quién | Qué |
|---|---|---|
| Ranking del mes | Top 3 del mes | 1 mes de Premium gratis |
| Racha de temporada | 3 rachas más largas al cierre de cada PAES | Por definir (pase gratis o 50% de descuento) |
| 1000 puntos en Historia en la PAES | Usuarios Premium que saquen puntaje máximo | $50.000 o $100.000 (por definir) |

Para el premio de 1000 puntos, por definir:
- Cómo se demuestra el puntaje (resultado oficial del DEMRE).
- Desde cuándo tiene que haber sido Premium (para que no compren justo antes de los resultados).
- Tope de ganadores o de presupuesto por año.
- Cómo se paga, considerando que puede ser menor de edad (a la cuenta del apoderado).

## 4. Privacidad

- En el ranking aparece un **apodo** que elige el alumno; nunca el correo ni el nombre real.
- Se puede participar sin aparecer en la tabla pública.

## 5. Antes de lanzar

- Bases del concurso escritas: quién participa, cómo se calcula, cuándo se cierra, cómo se entregan los premios.
  Revisar con abogado y contador (premios en dinero, menores de edad, impuestos).
- Técnicamente: una función del servidor que registre cada respuesta con su hora, la tabla
  del ranking en Firestore y una pantalla "Ranking" en la app.
