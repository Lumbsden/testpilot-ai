# Perfiles de generación local

En **Test Plans** o en **Requisitos** de un proyecto activo con requisitos, elige un perfil antes de generar. El selector muestra qué modelo usará Ollama. La elección se recuerda en ese navegador y se puede quitar con **Usar modelo de Configuración**. Si el almacenamiento local está bloqueado, se indica que la preferencia es temporal.

La primera vez se propone Equilibrado si el modelo configurado es `qwen3:4b`. Cuando se ha configurado otro modelo se respeta esa elección. El perfil se aplica únicamente a la generación de casos. No modifica la configuración de Ollama ni el modelo para otras operaciones. Si el modelo falta, instálalo en Ollama y pulsa **Actualizar modelos** o elige otra opción disponible.

| Perfil | Modelo local | Cuándo usarlo |
| --- | --- | --- |
| Rápido (`fast`) | `nemotron-3-nano:4b` | Para un primer borrador. Sin segunda pasada de cobertura. |
| Equilibrado (`balanced`) | `qwen3:4b` | Para uso habitual. Si hay casos aceptados, vuelve a pedir las omisiones agrupadas por lote. |
| Exhaustivo (`exhaustive`) | `qwen3:4b` | Para permisos, sesiones y reglas extensas. Solicita precondiciones explícitas y recupera cada omisión por separado incluso si no quedó ningún caso inicial. |

Cada perfil procesa lotes de hasta tres criterios y aplica las mismas comprobaciones de coherencia. La recuperación está limitada a una pasada y excluye reglas reconocidas como pendientes de definición. Se mantienen los reintentos técnicos por datos inválidos y detalles sin respaldo. Al recuperar un criterio se quita el aviso interno resuelto. Se conservan las preguntas del modelo y el recuento de descartes.

## Contrato

`POST /api/generate` acepta el campo opcional `profile` junto a `requirements`. Al omitirlo se usa la configuración manual anterior. La respuesta incluye el perfil solicitado y el nombre del modelo efectivo. El cliente verifica ambos también en el resultado final del flujo NDJSON. Los perfiles desconocidos se rechazan antes de consultar Ollama. Si Ollama está desconectado, falta el modelo, devuelve otro nombre o entrega una respuesta truncada, no se sustituye el plan existente.

Se mantienen los límites de 10 000 caracteres, 300 segundos por lote y 20 minutos totales por defecto. En requisitos extensos conviene separar reglas con viñetas y agruparlas por tema. Una segunda pasada puede requerir varias llamadas, especialmente en Exhaustivo.

## Medición con Ollama local

Se procesaron [préstamos de equipos](fixtures/profiles/prestamos.txt) (1 309 caracteres, 6 criterios) y [archivo de expedientes](fixtures/profiles/expedientes.txt) (2 930 caracteres, 12 criterios). Ambos son sintéticos y se normalizaron a LF. Los casos incluyen permisos, caducidad de sesión, cantidades, referencias vacías o con longitud exacta y conservación del estado tras un rechazo.

Los tiempos incluyen la consulta local, la carga de modelo cuando corresponde y la recuperación. Se usó Node.js 25.2.1 en Windows, temperatura 0, contexto de 4 096 tokens y límite de 1 200 tokens por respuesta. Se muestra una ejecución completa por combinación. Rápido y Equilibrado se midieron antes de retirar los avisos internos ya resueltos. La limpieza de avisos no interviene en los casos, la cobertura ni los reintentos. Exhaustivo se volvió a medir después del ajuste de precondiciones. No se controló el estado de la caché y los tiempos pueden variar.

**Declarados** cuenta los criterios citados por la IA antes de revisar la coherencia. **Con caso** cuenta los criterios con al menos un vínculo tras el filtro. Las omisiones se muestran por número de criterio del documento. La cobertura sigue en `pending_qa_review`. No se ejecutaron los casos en una aplicación de préstamos o expedientes.

| Perfil | Documento | Declarados | Con caso | Llamadas | Recuperación | Tiempo | Omisiones |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rápido | Préstamos | 6 | 3/6 | 2 | 0 | 73,1 s | 3, 5, 6 |
| Rápido | Expedientes | 12 | 4/12 | 4 | 0 | 123,1 s | 1, 2, 3, 5, 6, 9, 11, 12 |
| Equilibrado | Préstamos | 6 | 6/6 | 3 | 1 | 80,9 s | — |
| Equilibrado | Expedientes | 12 | 7/12 | 7 | 3 | 192,8 s | 1, 2, 3, 11, 12 |
| Exhaustivo | Préstamos | 6 | 6/6 | 2 | 0 | 57,3 s | — |
| Exhaustivo | Expedientes | 12 | 11/12 | 6 | 2 | 109,0 s | 11 |

Exhaustivo obtuvo la mayor cobertura tras el filtro (17/18, 94,4 %) y el menor tiempo acumulado de esta ronda (166,3 s). Equilibrado obtuvo 13/18 (72,2 %, 273,6 s) y Rápido 7/18 (38,9 %, 196,2 s). Rápido hizo menos llamadas y no garantiza menor latencia. La diferencia de cobertura entre Exhaustivo y Equilibrado fue de cuatro criterios, o 22,2 puntos porcentuales. Esta muestra no permite generalizar a otros documentos o equipos.

La única omisión de Exhaustivo fue el criterio 11 de expedientes. Hay que probar que al recibir una petición de traslado de 16 carpetas se rechace la operación y no cambien las existencias en origen. También conviene revisar el criterio 9, donde el paso propone comprar copias aunque la regla solo habla de pedirlas. Este ejemplo ilustra por qué las referencias aceptadas por el filtro todavía requieren revisión.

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

- `npm test` completó 213 pruebas sin fallos en la ronda final. Una ejecución previa registró un fallo intermitente del bloqueo del historial de Postman. Las 14 pruebas de ese módulo pasaron por separado. No se cambió el almacenamiento del historial.
- `npm run build` completó el chequeo de tipos y la compilación de producción.
- Se comprobó en el navegador la selección de los tres perfiles en Test Plans y la persistencia tras recargar. Las pruebas de generación real se ejecutaron desde el generador del servidor.
