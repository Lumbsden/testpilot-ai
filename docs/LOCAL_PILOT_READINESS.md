# Estado y riesgos del piloto local

## Evaluación

TestPilot AI no está listo ni autorizado para un piloto empresarial. Esta iteración elimina la integración cloud de generación y los recursos de fuente remota, añade persistencia de metadatos de proyectos y ofrece un servidor local de distribución. No equivale a completar la edición v1.0 solicitada.

## Funciones implementadas en este repositorio

- Casos revisables generados exclusivamente mediante Ollama en loopback, con validación y modo manual cuando no está disponible.
- Importación y ejecución Postman local restringida a `GET` y destinos autorizados.
- Historial Postman saneado, exportaciones JSON/CSV/impresión, comparación y análisis local de fallos.
- Proyectos locales con persistencia validada; por proyecto se administran requisitos, criterios de aceptación, casos manuales, ejecuciones/retesting, defectos y enlaces explícitos de ejecuciones Postman con casos seleccionados.
- Dashboard y matriz de trazabilidad derivados de los registros disponibles; no atribuyen métricas agregadas de Postman a casos individuales.
- Carga local de evidencias permitidas, identificadores aleatorios, hash SHA-256 y límites. Las imágenes PNG/JPEG se verifican y muestran en la vista PDF imprimible; DOCX las incrusta y el paquete Markdown contiene los archivos del snapshot.
- Informes QA como snapshots inmutables con versiones, métricas disponibles, trazabilidad, limitaciones, conclusión y estados de revisión humana.
- Exportaciones JSON, CSV protegido contra fórmulas, DOCX, Markdown independiente y paquete Markdown ZIP.
- Suites Postman locales reutilizables con asociaciones explícitas por solicitud a casos; ejecución revalidada, historial y PNG generada automáticamente.
- Borradores de defecto basados en resultados fallidos vinculados, propuestos por Ollama local y editables antes de guardar. La severidad/prioridad y las hipótesis no se aceptan automáticamente.
- Distribución de `dist/` desde el backend Node local y scripts PowerShell de instalación, inicio, detención y diagnóstico.

## Condiciones que bloquean la aceptación empresarial

- La prueba funcional completa debe repetirse en una instalación limpia de Windows y en un segundo equipo; todavía no se certifica operación desconectada. `Start`, `Diagnose` y `Stop` sí se ejercitaron con puerto y almacenamiento temporales aislados; `Install` no se ejecutó porque realiza `npm ci`.
- No se ha verificado por captura de red que Postman CLI, Ollama, npm y sus componentes no realicen comunicaciones adicionales. Las opciones de privacidad de Postman descritas abajo no equivalen a garantía de cero tráfico.
- No se ha revisado/confirmado la ACL efectiva de `%LOCALAPPDATA%\TestPilotAI`, cifrado de disco, copias de seguridad ni restauración. El producto no cifra datos a nivel de aplicación.
- El almacenamiento local tiene límites y validación, pero no ofrece rotación automática, recuperación automática de corrupción, copia de seguridad ni restauración. No elimina automáticamente historial, evidencias ni versiones.
- La revisión/aprobación es un registro humano local; no es una firma digital, identidad corporativa autenticada ni flujo multiusuario con control de acceso.
- Postman requiere una asociación explícita por solicitud; no se infiere que una respuesta cubra criterios no mapeados. La ejecución de una suite configurada conserva los registros anteriores.
- El retesting manual conserva su vínculo a la ejecución anterior. Las suites API se pueden ejecutar nuevamente y registran nuevas ejecuciones, pero aún no existe un vínculo específico `retestOf` desde una ejecución Postman a un defecto; no se cambia el estado de defectos automáticamente.
- La evidencia conserva un vínculo directo a un único objeto QA. La evidencia Postman se vincula a la ejecución y queda trazable mediante los casos asociados; todavía no se comparte como un mismo registro entre la ejecución y el defecto relacionado.
- DOCX se genera como OOXML local sin dependencia de Office; su paquete con PNG se validó, pero no se pudo abrir en Word/LibreOffice porque no hay un lector instalado. El DOCX incrusta PNG/JPEG; otros tipos se conservan como referencias. PDF usa la vista local imprimible; se requiere validar su renderizado final en el navegador/dispositivo objetivo.

## Límites de seguridad conocidos

- Los servicios de aplicación se enlazan a loopback. Esto no es autenticación local: otros procesos del mismo usuario pueden acceder al servicio.
- La generación/análisis Ollama se dirige a `127.0.0.1`; no se implementó proveedor externo ni fallback.
- El runner pasa `--no-report-events`, `--no-upload-headers`, `--no-upload-request-bodies`, `--no-upload-response-bodies`, `--no-insecure-file-read`, `--ignore-redirects` y límites de tiempo; además define `POSTMAN_CLI_SKIP_UPDATE_CHECK=1`. La ayuda local de Postman CLI 1.97.2 documenta que `--no-report-events` evita eventos, resultados y analítica de esas canalizaciones. No se encontró una opción explícita de telemetría cero en la ayuda de `collection run`; no se realizó captura de red, por lo que no se garantiza ausencia de comunicaciones adicionales del CLI, Ollama, npm, Windows o dependencias.
- En esta continuación se ejecutó Postman CLI 1.97.2 en almacenamiento temporal aislado contra dos servicios loopback controlados: HTTP 200 produjo solicitud `passed` y HTTP 503 produjo `assertion-failed`; se guardaron historial, mapping por solicitud y evidencia PNG. Ollama local `qwen3:4b` estuvo disponible y generó un borrador de defecto sobre hechos sintéticos. Estas ejecuciones no prueban ausencia de comunicaciones adicionales del CLI.
- `npm audit --offline --json` reportó cero vulnerabilidades conocidas con sus datos locales; no se verificaron avisos de seguridad actualizados ni licencias de todos los paquetes.
- Los modos POSIX de permisos no garantizan ACL privadas en Windows; no se realizó comprobación de ACL/BitLocker/OneDrive.
- No se deben cargar documentos sensibles. Los metadatos de evidencias se exportan; los blobs se conservan solo en almacenamiento local.

No usar documentos reales, credenciales ni endpoints empresariales hasta cerrar y verificar estas condiciones.

## Distribución

En una copia limpia de Windows con Node.js 22.12 o posterior:

```powershell
.\scripts\Install-TestPilot.ps1
.\scripts\Start-TestPilot.ps1
```

La instalación de npm puede requerir Internet. Ollama, su modelo y Postman CLI se instalan por separado y no se redistribuyen. La aplicación usa Node.js para servir `dist/`; no usa Vite Dev Server en este modo. Para parar, ejecutar `.\scripts\Stop-TestPilot.ps1`. Para revisar dependencias y puertos, ejecutar `.\scripts\Diagnose-TestPilot.ps1`.

La aceptación en una segunda computadora y la comprobación de operación realmente desconectada quedan pendientes; no se simularon.
