# Estado tecnico de generacion IA

Fecha de cierre: 2026-12-07
Rama: `fix/ai-generation-performance`

## IMPLEMENTADO

- Segmentacion adaptativa, lotes secuenciales, timeouts configurables y recuperacion de cobertura.
- Catalogo centralizado de datos sinteticos, longitudes deterministas y contrato estructurado `testData`.
- Validacion de marcadores, pasos, criterios, detalles inventados y cobertura declarada.
- Progreso NDJSON, cancelacion y conservacion del plan anterior.
- Configuracion multimodelo local centralizada en `shared/ai-config.mjs`.
- Descubrimiento de modelos instalados mediante `GET /api/tags`.
- Persistencia local del proveedor y modelo seleccionado en `ai-config.json`.
- Selector Golden Eclipse en Configuracion con disponibilidad, tamanos, estado de Ollama y bloqueo durante llamadas IA activas.
- Propagacion del modelo activo a generacion de casos, analisis Postman, defectos e informes.
- No se habilitan proveedores cloud.

## PROBADO

La regresion completa de este estado aprobo 184 pruebas y fallo 0. `npm run build`, `npm run typecheck` y `git diff --check` tambien finalizaron correctamente. Se agregaron pruebas de descubrimiento, persistencia, seleccion y bloqueo multimodelo.

La API local de Ollama confirmo estos modelos instalados:

- `qwen3:4b` (2.5 GB, 4.0B)
- `nemotron-3-nano:4b` (2.8 GB, 4.0B)

Las ejecuciones reales previas con `qwen3:4b` usaron requisitos sinteticos sin datos empresariales:

| Tamano aproximado | Duracion | Lotes | Casos | Cobertura declarada |
| ---: | ---: | ---: | ---: | ---: |
| 100 caracteres | 56.6 s | 1 | 3 | 1/1 |
| 500 caracteres | 59.6 s | 1 | 3 | 1/1 |
| 1,000 caracteres | 51.6 s | 1 | 3 | 1/1 |
| 3,000 caracteres | 155.6 s | 3 | 9 | 6/7 |
| 10,000 caracteres | 584.9 s | 10 | 25 | 20/24 |

La cobertura declarada no equivale a cobertura validada por QA. Las coberturas incompletas se conservan y muestran al usuario.

### Comparacion real secuencial

Se ejecutaron los dos modelos uno despues de otro con los mismos requisitos sinteticos locales, de longitud exacta 500 y 3,000 caracteres. El benchmark no incluyo informacion empresarial.

| Modelo | Entrada | Duracion | Tokens entrada/salida | Lotes | Reintentos | Errores | Casos | Cobertura declarada | Calidad observada |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| qwen3:4b | 500 | 165.1 s | 1,799 / 1,048 | 2 (1 recuperacion) | 1 | 0 | 6 | 3/3 | Positivo, Negativo, Borde; sin marcadores ni longitudes invalidas |
| qwen3:4b | 3,000 | 175.4 s | 3,025 / 1,785 | 3 (1 recuperacion) | 0 | 0 | 9 | 4/7 | Positivo, Negativo, Borde; sin marcadores ni longitudes invalidas |
| nemotron-3-nano:4b | 500 | 34.3 s | 913 / 241 | 1 | 0 | 0 | 0 | 0/3 | JSON valido, sin casos; 3 aclaraciones y 4 supuestos |
| nemotron-3-nano:4b | 3,000 | 37.5 s | 2,338 / 368 | 2 | 0 | 0 | 0 | 0/7 | JSON valido, sin casos; 5 aclaraciones y 6 supuestos |

Una segunda comprobacion con criterios de reserva explicitos mostro que Nemotron tambien puede producir casos estructurados (3 casos, 4/5 criterios, 89.9 s) y que el servidor sustituye los datos sinteticos con longitudes exactas. En esa misma entrada Qwen devolvio datos inconsistentes y fue rechazado tras su reintento; no se oculta como aprobado.

## SEGURIDAD Y RESPALDO

- El unico proveedor habilitado es Ollama local en `127.0.0.1`.
- Los nombres de modelo se validan contra el catalogo local; no se aceptan URLs ni credenciales.
- No se incorporan secretos, `.env`, datos empresariales ni evidencias reales.
- `tatus --short`, `tatus -sb` y otros archivos locales no relacionados permanecen fuera del commit.

## LIMITACIONES

- La calidad y cobertura dependen del modelo seleccionado y requieren revision humana.
- Nemotron cumplio el contrato JSON, pero en el benchmark generico produjo respuestas sin casos; Qwen presento un rechazo por datos inconsistentes en una variante semantica. Esto impide declarar equivalencia de calidad entre modelos.
- Los tiempos reales son sensibles a carga local CPU/GPU y no deben extrapolarse como SLA.
- Un modelo instalado puede dejar de estar disponible; la interfaz no cambia silenciosamente a otro modelo.
- Las metricas de tokens pueden ser nulas si Ollama no las reporta.

## Seguimiento del rechazo de Qwen en reservas

Sobre la base `d51a166`, Qwen3:4b devolvió `email_valid` con `type: "email", length: 25` en los cuatro intentos de reservas (dos por entrada). El esquema enviado a Ollama permitía ese campo. El validador lo rechazó con `AI_INVALID_TEST_DATA`. Al reproducir las cuatro respuestas con el validador original, quitar solo la longitud del correo en copias de diagnóstico permitió validar las cuatro. La corrección deriva del catálogo un esquema específico por tipo y mantiene el control del servidor.

| Entrada sintética | SHA-256 | Casos entregados después | Declarada | Revisión del diseño |
|---|---|---:|---:|---|
| [Reservas, 500 caracteres](fixtures/reservas/reservas-500.txt) | `24b4378f1215d8689c2bbbae1059138b198a88a04e01a05ca61ac1621abd7b00` | 5 | 4/5 | 1 completa, 3 parciales, 1 sin cubrir |
| [Reservas, 3.000 caracteres](fixtures/reservas/reservas-3000.txt) | `30c0a5e2d368e286767dfdebadb19697f6ec5915c29575a4f442970626164fac` | 9 | 7/7 | 7 parciales |

Para reproducir el benchmark, lee el archivo completo como UTF-8 y pásalo al generador tal cual, incluido el relleno. Puedes verificar sus bytes desde la raíz del repositorio con `Get-FileHash docs/fixtures/reservas/*.txt -Algorithm SHA256` en PowerShell.

Ambas generaciones terminaron sin reintentos por validación. En la corta quedó sin caso el tratamiento de entradas no confiables. En la larga, el escenario de borde usa una política de contraseñas ausente del requisito. La revisión evalúa el diseño; la ejecución funcional y aprobación humana de los casos siguen pendientes.

## PENDIENTES

- Repetir la comparacion con una bateria mas amplia de requisitos semanticos antes de declarar a Nemotron apto como modelo predeterminado.
- Revisar con QA los criterios descubiertos como incompletos y los casos rechazados por datos inconsistentes.
- Mantener pendiente la habilitacion de cualquier proveedor cloud.
