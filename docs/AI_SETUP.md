# Configurar Ollama local

TestPilot AI utiliza Ollama como único proveedor de IA. La aplicación no requiere claves API y no envía requisitos a proveedores cloud.

1. Instala Ollama desde su distribución oficial e inicia el servicio local.
2. Descarga el modelo configurado:

   ```powershell
   ollama pull qwen3:4b
   ```

3. Inicia TestPilot AI y consulta el indicador de disponibilidad. El backend se conecta exclusivamente a `http://127.0.0.1:11434`.
4. Si Ollama está apagado o el modelo no está disponible, los flujos manuales, el historial y los reportes siguen disponibles; solo se desactivan las funciones que requieren IA.

El requisito se valida en el servidor y se envía al modelo local como dato no confiable. La salida requiere validación y revisión humana; nunca ejecuta pruebas ni aplica cambios automáticamente.

La comprobación de salud verifica la presencia del modelo, no la calidad de sus respuestas. El análisis y la generación tienen límites de tamaño, concurrencia y tiempo de espera. La ejecución local no constituye por sí sola una auditoría de las comunicaciones del sistema operativo ni de la instalación de Ollama.
