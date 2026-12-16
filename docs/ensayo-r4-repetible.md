# R4 — ensayo real repetible autorizado

El titular permite repetir el ensayo de prueba sin una regla externa que reserve el candidato para un solo uso. Esta decisión no cambia las protecciones productivas ni los ensayos históricos de un solo uso. No se toca el mecanismo de reserva existente.

- Rama aislada, caso sintético fijo, Pi 1.8.0 y mecanismo real de cambio de modelo de ASEN.
- En cada prueba se admite un 429 local, un cambio al puente de Pi, una única escritura y hasta dos peticiones HTTPS a NVIDIA. No se reintenta automáticamente.
- La etiqueta exacta del titular identifica el SHA; se exige el primer intento y controles CI, Release Gate y ensayo integral sin proveedor del mismo SHA, terminados antes de etiquetar.
- El secreto sólo se abre en el anfitrión Linux. Pi ejecuta como usuario sin privilegios, sin grupos adicionales, sin acceso a sudo ni al secreto de entorno. El anfitrión observa dos respuestas reales y comprueba el marcador antes del segundo envío; nunca reenvía contexto libre del repositorio.
- El recibo distingue el modelo puente observado en Pi del modelo NVIDIA validado por HTTPS. El coste facturado no se infiere: se requiere la cuenta de prototipado sin cargos adicionales declarada por el titular. Si el servicio devuelve error, se detiene.
- La salida conserva contadores, SHA, estado y tokens declarados por el proveedor. No se publica el informe bruto, ni la credencial, ni el texto del modelo. Sólo un resultado PASS con escritura nativa, cambio observado, proveedor confirmado y origen intacto acredita este ensayo; no equivale a aceptación global.

No ejecutar por iniciativa automática al publicar commits. El titular puede autorizar una repetición explícita con una nueva acción sobre la etiqueta tras la revisión del candidato.
