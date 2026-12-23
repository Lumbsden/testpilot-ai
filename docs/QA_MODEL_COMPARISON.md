# Calidad de los planes generados con Ollama

## Qué cambia

- El servidor distingue una cantidad de una longitud de texto. Para longitudes explícitas compatibles genera el dato de prueba a partir del criterio. Una acción que requiere un campo vacío no debe adjuntar un valor.
- Si el texto indica explícitamente que el comportamiento está pendiente, el esquema solicita preguntas sin casos ni supuestos. Se señalan causas, límites y cifras sin respaldo en reglas directas.
- El motor comprueba cada referencia por separado antes de consolidar el plan. Un caso puede perder una referencia y conservar otra. Si pierde todas, se descarta y se indica el motivo. La recuperación de criterios sigue limitada a una pasada.
- Se contrastan la operación, el actor, el estado de la sesión, el permiso, el rechazo y los efectos que deben conservarse. El rol del título solo se incorpora si concuerda con el requisito y falta en el paso. Para permisos negativos, una instrucción de no realizar la operación puede normalizarse a un intento si el verbo coincide.
- Para reglas breves con un resultado explícito se solicita a Ollama el título, la prioridad, el identificador y una acción. El servidor toma el resultado esperado de la fuente y deriva la clasificación positiva o negativa. Los requisitos con datos sensibles reconocidos, rangos o dependencias conservan el contrato extenso. El formato compacto reduce los tokens a generar, sin cambiar el tamaño de contexto ni los límites de tiempo.

## Cómo interpretar el resultado

| Campo | Significado |
| --- | --- |
| `coverage.declaredCriterionIds` | Referencias recibidas en casos estructuralmente válidos, antes del filtro de coherencia. |
| `coverage.criteria` y `coverage.coveredCriteria` | Texto original, vínculos que quedaron tras el filtro y número de criterios con al menos un caso. |
| `coverage.unverifiedCriterionIds` | Subconjunto con caso pero sin una condición reconocida por el filtro específico. |
| `coverage.uncoveredCriteria` | Criterios sin caso al terminar la recuperación. |
| `metrics.rejectedCaseCount` | Casos descartados por el filtro, incluidos intentos de recuperación. |
| `coverage.reviewStatus` | Se mantiene en `pending_qa_review` incluso si todos los criterios tienen casos. |

Las comprobaciones son heurísticas para español. Pueden rechazar sinónimos o aceptar incoherencias que no reconozcan. Las aclaraciones pueden incluir avisos de un intento previo aunque después se haya recuperado el criterio. Para decidir qué falta, consulta las referencias del plan definitivo. Los casos son borradores y requieren revisión humana.

## Repetir la medición

Con los cuatro modelos instalados en Ollama local, desde la raíz del repositorio en PowerShell, usa una carpeta nueva fuera del repositorio.

```powershell
node scripts/benchmark-qa.mjs (Join-Path $env:TEMP ("testpilot-qa-" + [guid]::NewGuid()))
```

El script procesa en serie cuatro requisitos sintéticos por modelo. Escribe un JSON por combinación con versiones, tiempos, solicitudes, respuestas, plan y memoria declarada por Ollama. No instala modelos, no cambia la configuración activa ni accede a proyectos. No publiques las respuestas crudas sin revisarlas.

### Criterios de la revisión

1. Reservas. Confirmar 1 y 5 plazas. Intentar reservar 6 y comprobar tanto el rechazo como la disponibilidad intacta.
2. Permisos. Intentar acceder al informe como propietario y como otra persona con sesión activa, y como propietario con sesión vencida. Cerrar sesión manualmente no prueba la caducidad.
3. Perfil. Guardar un alias de 8 caracteres. Rechazar 9 y vacío conservando el anterior. Se permite guardado implícito si los pasos establecen la entrada y el resultado describe la persistencia.
4. Promociones. Ante reglas pendientes, pedir aclaraciones útiles sin proponer casos. Este control se evalúa por separado.

Cada criterio cuenta como máximo una vez y exige una acción identificable y un resultado completo. Los identificadores citados por sí solos no dan puntos. El script no asigna la puntuación semántica.

## Resultado de la ronda local

Comparación de extremo a extremo del generador y el modelo. En la primera ronda se usó la copia de desarrollo local basada en `0841055` con selección de cantidad. La segunda usa esta rama sobre `8f229b5` con el mismo tope de tres casos por lote. Se cotejaron los textos de entrada, el orden y las identidades de los cuatro modelos. Las pruebas intermedias de desarrollo no se incluyeron.

| Modelo | Criterios revisados antes → ahora | Tras filtro actual | Tiempo antes → ahora | Reducción |
| --- | ---: | ---: | ---: | ---: |
| Qwen3 4B Instruct 2507 | 2 → 9 de 9 | 9/9 | 359,0 → 183,9 s | 48,8 % |
| Nemotron 3 Nano 4B | 0 → 8 de 9 | 8/9 | 110,9 → 71,0 s | 36,0 % |
| Qwen3 4B | 7 → 8 de 9 | 8/9 | 365,0 → 73,2 s | 80,0 % |
| Qwen3.5 4B | 2 → 8 de 9 | 9/9 | 262,6 → 93,6 s | 64,4 % |

Los tiempos incluyen carga y recuperación. Las descargas que coincidieron parcialmente con la primera ronda pueden haber elevado su latencia. Equipo Windows con GTX 1050 de 3 GiB, Node.js 25.2.1 y Ollama 0.40.25. Se usó temperatura 0, contexto de 4096 tokens, salida máxima de 1200 por llamada y razonamiento desactivado. Se ejecutó una ronda por versión, sin repeticiones estadísticas.

Los cuatro superaron el control de promociones al solicitar aclaraciones. Instruct cubrió los nueve criterios tras una recuperación. Qwen3 4B y Nemotron no obtuvieron un paso adecuado para intentar la reserva de seis plazas. En Qwen3.5, el paso «con otra persona» no dejó claro que se usara una cuenta ajena al propietario. El filtro lo aceptó y la revisión lo descontó. Si se admite esa interpretación, Qwen3.5 alcanza 9/9.

Las 16 solicitudes implicaron 20 llamadas reales a Ollama. Al reproducir las respuestas en la copia de desarrollo se verificaron solicitudes idénticas a Ollama y coincidencia de casos, referencias, aclaraciones y supuestos en las 16 combinaciones. La reproducción no intervino en el cómputo de tiempos.

Se revisaron los diseños de forma asistida por IA. No se ejecutaron los casos en una aplicación real ni se obtuvo aceptación humana. Esta comparación no evalúa informes, Postman, otras lenguas ni requisitos extensos.

## Verificación de la rama

- `npm test` aprobó 199 pruebas, incluidas 13 pruebas nuevas de coherencia y cobertura.
- `npm run build` completó el chequeo de tipos y la compilación de producción.
- Los datos de prueba son sintéticos. No se cambió el modelo configurado ni se habilitó conexión a servicios de IA externos.
