# Verificación y aceptación local

## Comprobaciones automatizadas de esta fase

Ejecutadas desde la raíz del proyecto:

- `npm test`: 123 pruebas aprobadas, 0 fallidas.
- `npm run build`: TypeScript del build y bundle Vite de producción aprobados.
- `npx tsc --noEmit -p tsconfig.json`: aprobado de forma independiente.
- `git diff --check`: aprobado.
- Navegador sobre el build de producción y backend con almacenamiento temporal: Overview, Requisitos, Defectos, Evidencias y Configuración; estado vacío, creación desde Overview, selección activa, sincronía de pestañas y diagnóstico.
- Aislamiento visual con dos proyectos sintéticos: un requisito de Alpha no aparece en Beta; tras recargar la aplicación el requisito siguió presente y el reinicio del backend conservó los dos proyectos.
- Configuración local comprobada con Ollama `qwen3:4b` y Postman CLI detectados; la UI no muestra la ruta del ejecutable ni la ruta del almacén.
- Consola del navegador en el build de producción sin errores durante la navegación; scrollbar lateral comprobada con color Golden Eclipse.
- Scripts PowerShell: análisis sintáctico de los cuatro scripts y del helper aprobado; `Get-TestPilotPort` comprobado con puerto predeterminado, override y puerto inválido.
- Postman CLI 1.97.2 real: colección de dos endpoints loopback temporales, un `passed` HTTP 200 y un `transport-error`; se confirmó el guardado del historial aislado.
- Ollama local real `qwen3:4b`: análisis de fallo explícito sobre ese resultado saneado, HTTP 200, hechos confirmados y salida conforme al esquema.
- Inicio, diagnóstico y detención de Windows: flujo validado con instancia, puerto y `%LOCALAPPDATA%` temporales; el listener quedó detenido y no se tocó el backend previo.
- UI de informes en navegador: generación de snapshot, envío a revisión y aprobación sintéticos; se confirmó el estado/decisión y se comprobó que la vista de impresión muestra solo el informe.
- DOCX: paquete ZIP y las cinco partes XML requeridas se abrieron y analizaron con .NET; no hay Word/LibreOffice instalado para revisar renderizado final.

Estas pruebas usan fixtures sintéticos, almacenamiento temporal y mocks. No equivalen a aceptación visual integral ni a operación en una instalación limpia o segundo equipo.

## Funcionalidad que sigue sin verificarse

- Ejecución de `Install-TestPilot.ps1` en copia limpia (ejecuta `npm ci`, potencialmente con red).
- Apertura de DOCX en las versiones corporativas de Word/LibreOffice y generación de un PDF real.
- Flujo funcional completo de requisitos/casos/evidencias/Postman/informe con datos temporales; esta corrección validó navegación, persistencia de requisito y aislamiento, no toda la operación de los módulos.
- Captura de red que confirme todas las comunicaciones de Postman CLI, Ollama, npm y componentes del sistema.
- Persistencia, permisos ACL, respaldo/recuperación y operación desconectada en un segundo equipo.

No usar documentos reales, credenciales ni endpoints empresariales hasta cerrar las restricciones de [readiness](LOCAL_PILOT_READINESS.md).

## Lista para validación manual controlada

1. Utilizar una copia de prueba del proyecto y un directorio de datos temporal; no copiar `.env` ni datos personales.
2. Crear un proyecto, un requisito con criterios de aceptación y un caso relacionado.
3. Registrar un resultado manual fallido y un retest posterior; comprobar que ambas ejecuciones siguen visibles.
4. Crear un defecto vinculado y verificar filas/indicadores de la matriz de trazabilidad y el dashboard.
5. Si Postman CLI está autorizado, importar una colección GET solo hacia servicios locales expresamente aprobados. Asociar la ejecución guardada a proyecto y casos manualmente.
6. Cargar una evidencia sintética PDF/PNG/TXT y confirmar descarga, SHA-256 y vínculo; intentar una extensión no permitida y comprobar el rechazo.
7. Generar un informe, revisar exclusiones/limitaciones/resultados y exportar JSON, CSV y DOCX. Probar **Imprimir / Guardar PDF**; verificar que el estado permanece en borrador hasta una acción humana.
8. Enviar el informe a revisión, registrar decisión/comentarios y crear una nueva versión después de modificar los datos fuente.
9. Reiniciar la aplicación de prueba y verificar persistencia; comprobar que no se eliminan registros automáticamente.
10. Probar instalación/inicio/diagnóstico/detención con una copia aislada y confirmar que solo se detiene el PID registrado que pertenece a esa copia.
11. Desde el menú lateral, abrir Overview y contrastar sus indicadores con los dashboards de cada proyecto; actualizar y confirmar que solo aparecen métricas almacenadas.
12. Con dos proyectos sintéticos, abrir Requisitos, Defectos y Evidencias desde el menú lateral. Confirmar que la pestaña interna coincide, el proyecto seleccionado se mantiene al navegar y los registros de un proyecto no aparecen en el otro.
13. Sin proyecto seleccionado, verificar el estado vacío y las acciones para seleccionar o crear un proyecto.
14. En Configuración, comprobar Ollama/modelo, detección de Postman CLI, disponibilidad del índice local, límites y diagnóstico. Confirmar que no se muestran rutas, secretos ni valores de entorno.
15. Navegar mediante teclado y revisar la barra de desplazamiento Golden Eclipse en paneles con contenido largo. Confirmar que no hay errores en la consola del navegador.
