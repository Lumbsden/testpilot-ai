# Estado técnico de generación IA

Fecha de cierre: 2026-12-07
Rama: `fix/ai-generation-performance`
Proveedor validado: Ollama local

## Avances implementados

- Segmentación adaptativa de criterios y generación secuencial por lotes.
- Timeouts configurables por lote y para la generación completa.
- Validación estructural del plan generado y recuperación de criterios omitidos.
- Catálogo centralizado de datos sintéticos con longitudes deterministas.
- Compatibilidad con el contrato estructurado `testData` y pasos con `testDataIds`.
- Rechazo de marcadores desconocidos, malformados, no utilizados o ubicados en campos no autorizados.
- Rechazo de endpoints, códigos HTTP y mensajes literales inventados cuando no aparecen en el requisito.
- Métricas de duración, tokens, lotes iniciales, recuperación y lotes totales.
- Progreso en tiempo real mediante NDJSON, cancelación desde la interfaz y conservación del plan anterior.
- Cobertura declarada por IA diferenciada de la revisión QA pendiente.

## Resultados de validación

Se ejecutaron `npm test`, `npm run build`, `npm run typecheck` y `git diff --check`.
La regresión quedó en 181 pruebas aprobadas y 0 fallidas; la línea base anterior era de 170 aprobadas.

La consulta local de Ollama confirmó los modelos instalados qwen3:4b y
emotron-3-nano:4b. La comparación entre ambos queda pendiente junto con la selección multimodelo.

Las ejecuciones reales con `qwen3:4b` usaron requisitos sintéticos sin datos empresariales:

| Tamaño aproximado | Duración | Lotes | Casos | Cobertura |
| ---: | ---: | ---: | ---: | ---: |
| 100 caracteres | 56.6 s | 1 | 3 | 1/1 |
| 500 caracteres | 59.6 s | 1 | 3 | 1/1 |
| 1,000 caracteres | 51.6 s | 1 | 3 | 1/1 |
| 3,000 caracteres | 155.6 s | 3 | 9 | 6/7 |
| 10,000 caracteres | 584.9 s | 10 | 25 | 20/24 |

Las coberturas incompletas se informaron explícitamente; no se fabricaron casos para ocultarlas.

## Seguridad y respaldo

- El proveedor utilizado es local (`127.0.0.1`); no se habilitan servicios cloud.
- No se incorporan credenciales, tokens, archivos `.env`, datos empresariales ni evidencias reales.
- Los archivos locales no relacionados y el archivo accidental `tatus --short` se conservan fuera del commit.
- No se eliminan archivos locales ni se realiza despliegue.

## Limitaciones y pendientes

- El soporte multimodelo local queda pendiente para la siguiente sesión.
- La configuración todavía mantiene `qwen3:4b` como modelo fijo; falta descubrir modelos con `/api/tags`, seleccionar y persistir el modelo desde Configuración y propagarlo a generación, análisis, defectos e informes.
- Falta comparar Qwen3:4B y NVIDIA Nemotron 3 Nano 4B con requisitos idénticos y medir duración, tokens, cobertura, errores, reintentos y calidad.
- La cobertura de requisitos extensos puede permanecer incompleta y requiere revisión QA humana.
