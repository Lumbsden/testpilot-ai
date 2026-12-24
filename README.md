# TestPilot AI

Herramienta local de QA en desarrollo para Windows. Incluye gestión QA por proyecto, generación revisable mediante Ollama, pruebas API Postman con destinos locales autorizados, historial de ejecuciones y generación/versionado de informes técnicos.

Autoría de la distribución: **LUMBSDEN**. La versión mostrada por la aplicación se toma del campo `version` de `package.json`; la edición actual no se identifica como `1.0.0-rc.1` mientras sigan pendientes criterios de aceptación de distribución y seguridad.

**No está preparada ni aprobada para uso empresarial.** Las funciones de proyecto e informes se encuentran implementadas, pero falta la aceptación integral del flujo en una instalación limpia, validación de seguridad de Windows y confirmación de comunicaciones externas de herramientas locales. Consulta [estado y riesgos del piloto local](docs/LOCAL_PILOT_READINESS.md).

## Desarrollo

Requiere Node.js 22.12 o posterior y npm:

```powershell
npm ci
npm run dev
```

La interfaz de desarrollo estará en `http://127.0.0.1:5173`. Vite Dev Server solo se utiliza en desarrollo.

## Instalación local compilada en Windows

Desde una copia del proyecto:

```powershell
.\scripts\Install-TestPilot.ps1
.\scripts\Start-TestPilot.ps1
```

La instalación de dependencias con `npm ci` puede necesitar Internet. La aplicación compilada se sirve desde Node.js en loopback, sin Vite Dev Server. Usa `.\scripts\Stop-TestPilot.ps1` para detener únicamente el proceso registrado de esta instalación y `.\scripts\Diagnose-TestPilot.ps1` para diagnóstico. No se empaquetan Node.js, Ollama ni Postman CLI.

Para IA local, instala Ollama. `qwen3:4b` es el modelo predeterminado; desde Configuración se detectan mediante `/api/tags` los modelos instalados (incluido `nemotron-3-nano:4b`), se selecciona uno compatible y la elección se persiste únicamente en el almacenamiento local. Configura destinos Postman exclusivamente mediante `TESTPILOT_POSTMAN_ALLOWED_URLS` en una configuración local. No copies credenciales, datos empresariales ni `.env` al repositorio.

La generación de requisitos de hasta 10,000 caracteres procesa criterios y reglas en segmentos semánticos, con un máximo de tres casos por llamada local. El límite predeterminado es de 300 segundos por lote y 20 minutos para la generación completa; se puede ajustar con `TESTPILOT_GENERATION_BATCH_TIMEOUT_MS` (1,000–600,000) y `TESTPILOT_GENERATION_TOTAL_TIMEOUT_MS` (1,000–3,600,000). El timeout del cliente admite el máximo total configurable. Los planes muestran referencias a criterios sin cobertura; si falla un lote, no se devuelve el resultado parcial.

## Datos y validación

En Windows, los metadatos, historial, flujos QA por proyecto y documentos se guardan bajo `%LOCALAPPDATA%\TestPilotAI`; `TESTPILOT_DATA_DIR` permite cambiar el directorio. La migración del historial legado conserva el origen. Los reportes son snapshots versionados y no equivalen a aprobación: requieren revisión humana explícita.

El módulo QA por proyecto incluye requisitos y criterios de aceptación, casos manuales y retesting, defectos, evidencias locales y matriz de trazabilidad. Desde una colección Postman validada se pueden seleccionar casos explícitos por solicitud, guardar una suite local y volver a ejecutarla; el historial y una evidencia PNG generada se vinculan al proyecto. Los fallos asociados pueden enviarse a Ollama local para preparar un borrador de defecto, que requiere revisión antes de registrarse.

Los informes se generan como snapshots inmutables e incluyen los registros y referencias de evidencia disponibles. Exporta JSON, CSV, DOCX (con imágenes PNG/JPEG) y Markdown; **Markdown + evidencias (ZIP)** contiene el `.md` y archivos del mismo snapshot. **Imprimir / Guardar PDF** usa la vista imprimible local y las imágenes verificadas del snapshot. La creación del informe no implica aprobación humana.

El runner desactiva el envío de eventos y de encabezados/cuerpos, e indica a Postman CLI que omita la comprobación automática de actualizaciones. No hay una opción de telemetría cero verificada para esta versión; consulta [estado y riesgos del piloto local](docs/LOCAL_PILOT_READINESS.md) antes de usar datos sensibles.

Ejecuta `npm test`, `npm run build`, `npx tsc --noEmit -p tsconfig.json` y `git diff --check`. Estos checks no prueban una instalación en una segunda computadora ni acreditan la seguridad de todas las dependencias externas.

## Documentación

[Perfiles Rápido, Equilibrado y Exhaustivo y pruebas con requisitos largos](docs/GENERATION_PROFILES.md)

[Calidad de los casos y comparación de cuatro modelos locales](docs/QA_MODEL_COMPARISON.md)

[Configuración local de Ollama](docs/AI_SETUP.md) · [Arquitectura](docs/ARCHITECTURE.md) · [Estado y riesgos del piloto](docs/LOCAL_PILOT_READINESS.md) · [Verificación](docs/VALIDATION.md)

Licencia: [MIT](LICENSE).
