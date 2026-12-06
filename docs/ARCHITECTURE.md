# Arquitectura y decisiones

## Alcance actual

TestPilot AI es una herramienta local de QA. La interfaz usa React, TypeScript y Vite; un servidor Node.js gestiona generación con Ollama, importación de colecciones y ejecuciones reales mediante Postman CLI. No se requieren cuentas, suscripciones ni servicios en la nube.

El backend escucha en loopback. Postman solo ejecuta solicitudes `GET` a URLs locales declaradas en `TESTPILOT_POSTMAN_ALLOWED_URLS`; la importación reconstruye la colección con una lista cerrada de propiedades y la ejecución vuelve a validar los destinos. No se admiten scripts importados, headers personalizados, credenciales en URLs ni destinos externos. La demo y las colecciones importadas comparten el runner y el parser de reportes de Postman CLI.

Los planes de prueba se conservan en `localStorage` del navegador. La importación de colecciones no persiste el JSON original.

## Historial de ejecuciones

Las ejecuciones terminadas se guardan en `~/.testpilot-ai/postman-history.json`; `TESTPILOT_DATA_DIR` permite elegir otro directorio local. El JSON tiene versión de esquema 1 y guarda resultados saneados, no cuerpos HTTP, headers, secretos, stack traces ni la colección original. Las URL se representan para comparación mediante huellas SHA-256; no se incluyen en el historial ni en las exportaciones.

El escritor usa un lock de archivo entre procesos, una escritura temporal sincronizada y reemplazo atómico. Los registros y el archivo se validan al leer. Si el historial es corrupto o inaccesible, se conserva intacto y se informa el error. Un fallo al guardar no cambia el resultado de Postman: la API devuelve el resultado real e indica que el guardado falló.

El límite documentado es de 500 ejecuciones y 32 MiB (máximo 64 KiB por registro); no se purgan datos automáticamente. Al alcanzar el límite se requiere eliminar registros manualmente desde la interfaz, con confirmación. La interfaz solicita lotes de 25 y permite filtrar por fechas, colección y estado.

## Reportes y comparación

Cada ejecución se puede exportar a JSON o CSV saneados. El CSV escapa comillas y neutraliza prefijos de fórmulas para hojas de cálculo. La acción **Imprimir / Guardar PDF** prepara la vista individual para impresión del navegador; no genera un PDF mediante un servicio externo.

La comparación empareja solicitudes por colección, método, nombre y huella de destino local. Si no hay solicitudes identificables en común, se informa que no son comparables. Los cambios de duración y promedio de respuesta se muestran únicamente cuando el conjunto de solicitudes es idéntico. Dos mediciones aisladas no demuestran una regresión de rendimiento.

## Análisis de fallos con Ollama

El análisis es una acción explícita e independiente de la ejecución. Solo envía al Ollama local los contadores saneados del reporte y hasta 20 resultados individuales resumidos; no envía cuerpos, headers, URLs ni credenciales. Nombres de colecciones, solicitudes y assertions son datos no confiables. La respuesta debe cumplir un esquema estricto, y cada hipótesis debe citar índices de hechos confirmados. Las recomendaciones no se ejecutan ni aplican automáticamente. Si Ollama no está disponible, los reportes e historial siguen funcionando.

## Integración de IA para planes

La disponibilidad se consulta a `GET /api/health`. El backend verifica el modelo local y aplica límites de entrada, salida, tiempo y concurrencia. Los requisitos del usuario son datos no confiables y la salida se valida antes de actualizar la interfaz. Los resultados generados requieren revisión humana y no se presentan como pruebas ya ejecutadas.

## Validación

Ejecutar desde la raíz del proyecto:

```powershell
npm test
npm run build
npx tsc --noEmit -p tsconfig.json
git diff --check
```

La suite automatizada usa fixtures sanitizados y mocks controlados. Las verificaciones con Postman CLI y Ollama locales son adicionales y deben informarse únicamente cuando se hayan ejecutado.
