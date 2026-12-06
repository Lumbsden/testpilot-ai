# Arquitectura y decisiones

## Funcionalidad disponible y límites

TestPilot AI es una herramienta local de QA aún en desarrollo. La interfaz usa React y TypeScript; Node.js gestiona generación con Ollama, importación/ejecución de colecciones Postman, historial y metadatos de proyectos. No se requiere una cuenta ni servicio cloud para esas funciones.

El backend y el servidor de distribución escuchan en `127.0.0.1`. El servidor de producción sirve `dist/` directamente, aplica CSP local, deniega framing y no publica índices de directorio. Google Fonts fue eliminado; no se requieren recursos remotos para cargar la UI. Vite Dev Server se reserva para desarrollo.

Postman solo ejecuta solicitudes `GET` a URLs locales declaradas en `TESTPILOT_POSTMAN_ALLOWED_URLS`; la importación reconstruye la colección con una lista cerrada de propiedades y la ejecución vuelve a validar los destinos. No se admiten scripts importados, headers personalizados, credenciales en URLs ni destinos externos. La demo y las colecciones importadas comparten el runner y el parser. El proceso de ejecución transmite `--no-report-events`, desactiva la comprobación de actualizaciones y no sube headers ni cuerpos de solicitudes/respuestas.

La generación de casos y análisis de fallos usa exclusivamente Ollama en `127.0.0.1:11434`; no existe fallback a un proveedor cloud. La disponibilidad de Ollama es opcional. Los planes generados previamente se siguen conservando en `localStorage` del navegador y todavía no pertenecen a un proyecto.

## Proyectos y datos locales

El módulo inicial de proyectos conserva nombre, organización, descripción, responsable, ambiente, versión y ciclo. El archivo JSON tiene versión 1, se valida al leer, limita el total a 100 y usa lock de archivo más escritura temporal y reemplazo. Se puede editar o archivar; archivar no borra. Las operaciones de actualización no permiten cambiar el identificador ni el estado desde el cuerpo.

En Windows, el almacenamiento nuevo se ubica en `%LOCALAPPDATA%\TestPilotAI`; `TESTPILOT_DATA_DIR` lo puede cambiar. Se copia el historial legado desde `%USERPROFILE%\.testpilot-ai` si el destino no existe, sin borrar el origen. Los metadatos de proyecto no contienen campos libres de configuración ni registros de otros módulos.

Los módulos QA por proyecto mantienen requisitos, criterios de aceptación, casos manuales y ejecuciones de retesting append-only, defectos y enlaces explícitos de historial Postman a los casos elegidos por la persona usuaria. Los enlaces no infieren que los contadores agregados de una colección pertenezcan a un caso. Los registros se validan y limitan en almacenamiento local versionado.

El dashboard y la matriz muestran relaciones y recuentos derivados de los datos disponibles. Una tasa o cobertura no disponible se representa como no disponible, no como cero. Las ejecuciones Postman enlazadas siguen siendo registros del historial global; los módulos QA guardan el ID y los IDs de casos asociados en el proyecto.

Las evidencias aceptan PDF, PNG, JPEG, WEBP y TXT, con máximo 5 MiB por archivo y 50 MiB acumulados. Se guardan como blobs de nombre aleatorio, con SHA-256 y metadatos de vínculo; los reportes no contienen el blob. No se hace OCR, eliminación de EXIF ni inspección de contenido. Evitar cargar documentos sensibles.

Los informes se guardan como snapshots inmutables con número de versión por proyecto. Cada nueva generación toma una fotografía de requisitos, criterios, casos, retests, defectos, ejecuciones Postman enlazadas y metadatos de evidencias, además de exclusiones, conclusión y limitaciones. Los estados de borrador, revisión, aprobado, cambios solicitados y rechazado registran decisiones humanas; no son firma digital ni autenticación corporativa.

## Historial de ejecuciones

Las ejecuciones terminadas se guardan en `%LOCALAPPDATA%\TestPilotAI\postman-history.json` en Windows (o `~/.testpilot-ai` en otras plataformas). El JSON tiene versión de esquema 1 y guarda resultados saneados, no cuerpos HTTP, headers, secretos, stack traces ni la colección original. Las URL se representan para comparación mediante huellas SHA-256; no se incluyen en el historial ni en las exportaciones.

El escritor usa un lock de archivo entre procesos, una escritura temporal sincronizada y reemplazo atómico. Los registros y el archivo se validan al leer. Si el historial es corrupto o inaccesible, se conserva intacto y se informa el error. Un fallo al guardar no cambia el resultado de Postman: la API devuelve el resultado real e indica que el guardado falló.

El límite documentado es de 500 ejecuciones y 32 MiB (máximo 64 KiB por registro); no se purgan datos automáticamente. Al alcanzar el límite se requiere eliminar registros manualmente desde la interfaz, con confirmación. La interfaz solicita lotes de 25 y permite filtrar por fechas, colección y estado.

## Reportes y comparación

Cada ejecución se puede exportar a JSON o CSV saneados. El CSV escapa comillas y neutraliza prefijos de fórmulas para hojas de cálculo. La acción **Imprimir / Guardar PDF** prepara la vista individual para impresión del navegador; no genera un PDF mediante un servicio externo.

La comparación empareja solicitudes por colección, método, nombre y huella de destino local. Si no hay solicitudes identificables en común, se informa que no son comparables. Los cambios de duración y promedio de respuesta se muestran únicamente cuando el conjunto de solicitudes es idéntico. Dos mediciones aisladas no demuestran una regresión de rendimiento.

Los informes de proyecto se pueden exportar como JSON, CSV y DOCX. El CSV neutraliza fórmulas. **Imprimir / Guardar PDF** abre la vista de impresión local del navegador; no se transmite el informe a un proveedor externo. El límite es de 500 informes por almacén, hasta 2 MiB por snapshot y 32 MiB para el archivo documental completo; al alcanzar límites la operación falla de forma explícita y los registros existentes no se purgan automáticamente.

## Análisis de fallos con Ollama

El análisis es una acción explícita e independiente de la ejecución. Solo envía al Ollama local los contadores saneados del reporte y hasta 20 resultados individuales resumidos; no envía cuerpos, headers, URLs ni credenciales. Nombres de colecciones, solicitudes y assertions son datos no confiables. La respuesta debe cumplir un esquema estricto, y cada hipótesis debe citar índices de hechos confirmados. Las recomendaciones no se ejecutan ni aplican automáticamente. Si Ollama no está disponible, los reportes e historial siguen funcionando.

## Integración de IA para planes

La disponibilidad se consulta a `GET /api/health`. El backend verifica el modelo local y aplica límites de entrada, salida, tiempo y concurrencia. Los requisitos del usuario son datos no confiables y la salida se valida antes de actualizar la interfaz. Los resultados generados requieren revisión humana y no se presentan como pruebas ya ejecutadas. No se envían requisitos a proveedores externos.

## Distribución local y verificación

`npm run build` produce `dist/`. `npm run start` ejecuta el backend local, que también sirve ese directorio. Los scripts `scripts/Install-TestPilot.ps1`, `Start-TestPilot.ps1`, `Stop-TestPilot.ps1` y `Diagnose-TestPilot.ps1` simplifican la instalación y operación en Windows; `TestPilot.Common.ps1` comparte la lectura y validación de `PORT` para diagnóstico e inicio. No empaquetan runtime ni herramientas de terceros. La instalación inicial de npm puede conectarse a Internet. La validación en instalación limpia y en segundo equipo sigue pendiente.

La suite y las pruebas de API usan datos sintéticos y almacenamiento temporal. `npm audit --offline --json` informó cero vulnerabilidades conocidas en los metadatos locales disponibles en esta ejecución; esto no equivale a una auditoría online completa ni a una evaluación de licencias.

La versión Postman CLI 1.97.2 inspeccionada contiene funcionalidad de telemetría; el runner usa `--no-report-events` para desactivar los eventos del run, según la [documentación de agentes y CI](https://learning.postman.com/docs/postman-cli/postman-cli-agents-and-ci/). También fija `POSTMAN_CLI_SKIP_UPDATE_CHECK=1`, documentada en la [guía básica de Postman CLI](https://learning.postman.com/docs/postman-cli/postman-cli-basic/), para omitir la comprobación automática de actualizaciones y skills. No se verificó mediante captura de red que esas opciones desactiven todas las comunicaciones de la aplicación Postman ni la instalación de Ollama/Windows. No se debe procesar documentación empresarial confidencial hasta verificar las comunicaciones restantes, ACL de Windows, respaldos y recuperación.

## Validación

Ejecutar desde la raíz del proyecto:

```powershell
npm test
npm run build
npx tsc --noEmit -p tsconfig.json
git diff --check
```

La suite automatizada usa fixtures sanitizados y mocks controlados. Las verificaciones con Postman CLI y Ollama locales son adicionales y deben informarse únicamente cuando se hayan ejecutado.
