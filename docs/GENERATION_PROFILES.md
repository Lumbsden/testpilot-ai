# Perfiles de generación local

En **Test Plans** o en **Requisitos** de un proyecto activo con requisitos, elige un perfil antes de generar. El selector muestra qué modelo usará Ollama. La elección se recuerda en ese navegador y se puede quitar con **Usar modelo de Configuración**. Si el almacenamiento local está bloqueado, se indica que la preferencia es temporal.

La opción inicial es **Exhaustivo** con `qwen3:4b`. Si ya elegiste un perfil o el modelo de Configuración en el navegador, se respeta esa preferencia. Si la preferencia es inválida o no se puede leer, se vuelve a Exhaustivo. El perfil se aplica únicamente a la generación de casos. No modifica la configuración de Ollama ni el modelo para otras operaciones. Si el modelo falta, instálalo en Ollama y pulsa **Actualizar modelos** o elige otra opción disponible.

| Perfil | Modelo local | Cuándo usarlo |
| --- | --- | --- |
| Rápido (`fast`) | `nemotron-3-nano:4b` | Para un primer borrador. Sin segunda pasada de cobertura. |
| Equilibrado (`balanced`) | `qwen3:4b` | Para recuperar varias omisiones juntas. Si hay casos aceptados, vuelve a pedir las omisiones agrupadas por lote. |
| Exhaustivo (`exhaustive`) | `qwen3:4b` | Predeterminado. Para permisos, sesiones y reglas extensas. Solicita precondiciones explícitas y recupera cada omisión por separado incluso si no quedó ningún caso inicial. |

Cada perfil procesa lotes de hasta tres criterios y aplica las mismas comprobaciones de coherencia. La recuperación está limitada a una pasada y excluye reglas reconocidas como pendientes de definición. Se mantienen los reintentos técnicos por datos inválidos y detalles sin respaldo. Al recuperar un criterio se quita el aviso interno resuelto. Se conservan las preguntas del modelo y el recuento de descartes.

## Contrato

`POST /api/generate` acepta el campo opcional `profile` junto a `requirements`. Al omitirlo se usa la configuración manual anterior. La respuesta incluye el perfil solicitado y el nombre del modelo efectivo. El cliente verifica ambos también en el resultado final del flujo NDJSON. Los perfiles desconocidos se rechazan antes de consultar Ollama. Si Ollama está desconectado, falta el modelo, devuelve otro nombre o entrega una respuesta truncada, no se sustituye el plan existente.

Se mantienen los límites de 10 000 caracteres, 300 segundos por lote y 20 minutos totales por defecto. En requisitos extensos conviene separar reglas con viñetas y agruparlas por tema. Una segunda pasada puede requerir varias llamadas, especialmente en Exhaustivo.

## Medición con Ollama local

Se procesaron [préstamos de equipos](fixtures/profiles/prestamos.txt) (1 309 caracteres, 6 criterios) y [archivo de expedientes](fixtures/profiles/expedientes.txt) (2 930 caracteres, 12 criterios). Ambos son sintéticos y se normalizaron a LF. Los casos incluyen permisos, caducidad de sesión, cantidades, referencias vacías o con longitud exacta y conservación del estado tras un rechazo.

Se ejecutó una vez cada combinación con Ollama local en Windows y Node.js 25.2.1. Se conservaron los textos de la [medición anterior](https://github.com/Lumbsden/testpilot-ai/blob/55b92a3ced0107fcda88588d068cf31d65dc0ba8/docs/GENERATION_PROFILES.md), los modelos y los límites de 4 096 tokens de contexto y 1 200 de salida, con temperatura 0. Los tiempos incluyen la carga del modelo cuando corresponde y la recuperación. La caché y la carga del equipo pueden variar. Una ronda por versión no permite atribuir los cambios de velocidad a la corrección.

| Perfil | Antes | Ahora | Cobertura | Variación | Tiempo anterior | Tiempo nuevo |
| --- | --- | --- | --- | --- | --- | --- |
| Rápido | 7/18 | 7/18 | 38,9 % | 0,0 pp | 196,2 s | 151,5 s |
| Equilibrado | 13/18 | 15/18 | 83,3 % | +11,1 pp | 273,6 s | 199,4 s |
| Exhaustivo | 17/18 | 18/18 | 100 % | +5,6 pp | 166,3 s | 153,5 s |

**Declarados** cuenta los criterios citados por la IA antes de revisar la coherencia. **Con caso** cuenta los criterios con al menos un vínculo tras el filtro. Las omisiones se muestran por número de criterio del documento. La cobertura sigue en `pending_qa_review`. No se ejecutaron los casos en una aplicación de préstamos o expedientes.

| Perfil | Documento | Declarados | Con caso | Llamadas | Recuperación | Tiempo | Omisiones |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rápido | Préstamos | 6 | 3/6 | 2 | 0 | 52,4 s | 3, 5, 6 |
| Rápido | Expedientes | 12 | 4/12 | 4 | 0 | 99,1 s | 1, 2, 3, 5, 6, 9, 11, 12 |
| Equilibrado | Préstamos | 6 | 6/6 | 3 | 1 | 62,8 s | — |
| Equilibrado | Expedientes | 12 | 9/12 | 7 | 3 | 136,6 s | 1, 2, 3 |
| Exhaustivo | Préstamos | 6 | 6/6 | 2 | 0 | 44,5 s | — |
| Exhaustivo | Expedientes | 12 | 12/12 | 6 | 2 | 109,0 s | — |

Exhaustivo pasó de 17 a 18 criterios y tardó 2,1 segundos más que Rápido en el conjunto de los dos documentos (diferencia calculada antes de redondear). Equilibrado añadió los criterios 11 y 12 del archivo de expedientes. El segundo apareció tras repetir la consulta del propietario con sesión activa. Rápido mantuvo su cobertura. La variación se expresa en puntos porcentuales.

### Solicitudes rechazadas y criterio 11

Al reproducir las seis respuestas originales de expedientes, el primer intento pedía al usuario rechazar la operación. El segundo describía el traslado completo y omitía la recepción de la petición. El filtro exigía ese paso y descartaba ambos intentos.

El formato compacto ahora conserva la recepción de una petición o solicitud cuando el intento coincide con el objeto completo indicado en la regla. Se comprueban la operación, la cantidad y la ruta antes de reconstruir el paso. No se modificaron los documentos, los criterios de aceptación ni el cálculo de cobertura. Las pruebas de regresión mantienen sin cobertura los intentos con cantidad, ruta u operación diferentes.

En la ronda nueva, Exhaustivo vinculó `CRIT-011` al caso negativo `TC-012`, pendiente de revisión.

- **Paso** — Enviar una petición de traslado de 16 carpetas desde la oficina de recepción al depósito central y comprobar que el sistema la recibe.
- **Resultado esperado** — Se rechaza la operación sin modificar las existencias de la oficina de origen, aunque todas las carpetas tengan la identificación correcta.

El 100 % corresponde a los vínculos de estos dos documentos. En el criterio 9 conviene revisar el uso de «comprar» en un paso sobre un pedido de copias. Los controles automáticos no garantizan la precisión de todos los pasos.

## Ensayos previos y límites

En los primeros ensayos de Exhaustivo con `qwen3:4b-instruct-2507-q4_K_M`, préstamos agotó el tiempo de espera sin respuesta útil y expedientes llegó al límite de 1 200 tokens en la primera llamada. En pruebas parciales con ese modelo, separar criterios o reducir las repeticiones no evitó los descartes. Una acción añadía que el estudiante carecía de identificación. Por eso se seleccionó Qwen3 4B para este perfil.

El primer ensayo completo de Exhaustivo con Qwen3 vinculó 6/6 y 7/12 criterios. Omitió en los pasos condiciones de sesión y titularidad que sí aparecían en el requisito. Ahora, en el formato compacto, Exhaustivo puede anteponer el estado de sesión y el actor expresos cuando la regla comienza con esas precondiciones y la acción empieza con la operación indicada, sin un actor ni sesión propios. Se mantienen el texto original, el filtro de coherencia y la revisión humana.

La revisión de los pasos sigue siendo necesaria. En préstamos, Equilibrado propone obtener una autorización sin indicar claramente el intento de préstamo. En expedientes, los borradores pueden omitir la firma, el etiquetado o el estado del documento. El filtro comprueba condiciones concretas, sin certificar el significado completo de cada paso. Las pruebas automáticas comprueban por separado el límite de 10 000 caracteres y el rechazo de 10 001 con un proveedor simulado.

## Repetición local

Con ambos modelos instalados en Ollama, desde la raíz del proyecto y con una carpeta de salida nueva fuera del repositorio, ejecuta en PowerShell

```powershell
node scripts/benchmark-profiles.mjs (Join-Path $env:TEMP ("testpilot-perfiles-" + [guid]::NewGuid()))
```

Puedes añadir uno o más identificadores de perfil al final del comando. El script usa únicamente los dos textos sintéticos, llama al generador del servidor en serie y guarda solicitudes, respuestas y resultados en la carpeta indicada. Si falla una generación, registra el error y devuelve un código de salida distinto de cero al terminar la ronda. Revisa los datos antes de compartirlos.

## Verificación de la rama

- `npm test` completó 217 pruebas sin fallos, incluidas las de preferencia inicial, recuperación y descarte de cantidades o rutas incompatibles.
- `npm run build` completó el chequeo de tipos y la compilación de producción.
- En el navegador se verificó la selección inicial de Exhaustivo en Test Plans y la persistencia de una elección manual tras recargar.
- Se reprodujeron las respuestas capturadas con el cliente y la API local para verificar el traslado y la cobertura. Los tiempos de esa reproducción se excluyeron de la comparativa.
