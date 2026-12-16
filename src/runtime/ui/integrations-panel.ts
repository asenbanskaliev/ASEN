import type {IntegrationProfileInspection,InventoryInspection} from "./integration-profile-inspection.js";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";

function clean(value: string): string {
 return sanitizeTerminalText(value).replace(/\s+/gu, " ").trim();
}

function compactLine(value: string, width: number): string {
 return truncateForTerminal(clean(value), width);
}

/** Bounded, sanitized projection of public integration inventory and configured profiles. */
export function integrationPanel(inspection: IntegrationProfileInspection, width = 120): string[] {
 if (!Number.isInteger(width) || width < 1) throw new Error("Integration panel width must be a positive integer");
 const rows: string[] = [];
 if (inspection.commands.state === "unavailable" && inspection.tools.state === "unavailable" && inspection.profiles.state === "unavailable") {
  return [compactLine("Integraciones: no disponible; ninguna afirmación de conexión puede derivarse del inventario.", width)];
 }
 for (const section of ["commands", "tools"] as const) {
  const result = inspection[section];
  rows.push(compactLine(`Integraciones · ${section}: ${result.state}${result.limited ? " · parcial" : ""}${result.diagnostic ? ` · ${result.diagnostic}` : ""}`, width));
  for (const entry of result.entries) {
   const pieces = [
    `${entry.name}`,
    entry.namespace ? `(${entry.namespace})` : "",
    `${entry.status} · conexión ${entry.connection}`,
    `procedencia ${entry.provenance.source}${entry.provenance.scope ? `/${entry.provenance.scope}` : ""}${entry.provenance.origin ? `/${entry.provenance.origin}` : ""}`,
   ].filter(Boolean);
   rows.push(compactLine(pieces.join(" — "), width));
  }
 }
 if (inspection.profiles.state === "available") {
  if (inspection.profiles.snapshot) { rows.push(compactLine(`Perfil activo ${inspection.profiles.snapshot.active}: ${inspection.profiles.snapshot.source} · persistencia en proceso`, width)); }
  for (const route of inspection.profiles.routes) {
   rows.push(compactLine(`${route.role} · fuente ${route.source} · ${route.configured ? "configurado" : "por defecto"} · modelo ${route.model} · ejecución real desconocida`, width));
  }
 } else {
  rows.push(compactLine(`Perfiles: ${inspection.profiles.state} · ${inspection.profiles.diagnostic ?? "sin información"}`, width));
 }
 return rows;
}

export const INTEGRATION_DESTINATIONS = {comandos:"Comandos",herramientas:"Herramientas",perfiles:"Perfiles"} as const;
export type IntegrationDestination = keyof typeof INTEGRATION_DESTINATIONS;

function inventoryState(view: InventoryInspection): string {
 if (view.state === "unavailable") return "sin lectura";
 if (view.state === "empty") return "0 reportados";
 if (!view.limited) return `${view.entries.length} observados`;
 return view.entries.length ? `≥${view.entries.length} · parcial` : "parcial · sin filas visibles";
}

/**
 * Página de consulta: lo observado arriba; registros y procedencia por separado.
 * La salida histórica de entornos no interactivos permanece en integrationPanel.
 */
export function integrationSummaries(inspection:IntegrationProfileInspection):Record<IntegrationDestination,string>{
 const {commands,tools,profiles}=inspection;
 return {comandos:inventoryState(commands),herramientas:inventoryState(tools),
  perfiles:profiles.state==="unavailable"?"sin lectura":profiles.limited?"lectura parcial":"configuración visible"};
}

export function integrationDetail(inspection:IntegrationProfileInspection,destination:IntegrationDestination):string[]{
 const rows:string[]=[];
 if (destination === "perfiles") {
  const profile=inspection.profiles;
  rows.push("Ejecución real: sin verificar", "");
  if (profile.state === "unavailable") rows.push("Configuración no disponible.");
  else {
   rows.push(profile.snapshot ? `Sesión: ${profile.snapshot.active}` : "Sesión: sin perfil observado");
   for (const route of profile.routes) {
    rows.push(`• ${route.role}`,
     `  ${route.model === "configured" ? "Modelo configurado" : "Modelo sin definir"} · ${route.source}`);
   }
   if (!profile.routes.length) rows.push("No hay rutas visibles.");
   if (profile.limited) rows.push("Lectura parcial; pueden faltar rutas.");
  }
 } else {
  const inventory=destination === "comandos" ? inspection.commands : inspection.tools;
  rows.push("Conexión: sin verificar", inventoryState(inventory), "");
  for (const entry of inventory.entries) {
   rows.push(`• ${entry.name}${entry.namespace ? ` · ${entry.namespace}` : ""}`);
   const origin=[entry.provenance.source,entry.provenance.scope,entry.provenance.origin].filter(Boolean).join("/");
   rows.push(`  ${entry.status === "configured" ? "Configurado" : "Registrado"} · ${origin}`);
  }
 }
 return rows;
}

export function integrationPage(
 inspection: IntegrationProfileInspection, width: number, destination?: IntegrationDestination,
): string[] {
 const rows = [destination ? `Integraciones / ${INTEGRATION_DESTINATIONS[destination]}` : "Integraciones"];
 if(destination)rows.push(...integrationDetail(inspection,destination),"","Volver: /asen-integrations");
 else {
  const summaries=integrationSummaries(inspection);
  rows.push("Conexión: sin verificar","",
   `Comandos       ${summaries.comandos}`,`Herramientas   ${summaries.herramientas}`,`Perfiles       ${summaries.perfiles}`,
   "","Detalle: /asen-integrations <sección>","comandos · herramientas · perfiles");
 }
 return rows.map(row=>truncateForTerminal(sanitizeTerminalText(row),width));
}
