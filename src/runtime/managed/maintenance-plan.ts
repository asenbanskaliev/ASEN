import path from "node:path";

export const MAINTENANCE_PLAN_SCHEMA = "asen.maintenance-plan/v1" as const;

export type SetupMaintenanceIntent = "stage" | "verify" | "activate";

export interface SetupMaintenancePlanInput {
  packageRoot: string;
  prefix: string;
  home: string;
}

export interface SetupMaintenancePlanStep {
  readonly order: 1 | 2 | 3;
  readonly intent: SetupMaintenanceIntent;
  readonly executable: false;
}

export interface SetupMaintenancePlan {
  readonly schema: typeof MAINTENANCE_PLAN_SCHEMA;
  readonly operation: "setup";
  readonly executable: false;
  readonly packageRoot: string;
  readonly prefix: string;
  readonly home: string;
  readonly steps: readonly SetupMaintenancePlanStep[];
}

function copyAbsolutePath(value: string, field: keyof SetupMaintenancePlanInput): string {
  if (typeof value !== "string" || !path.isAbsolute(value)) {
    throw new TypeError(`${field} must be an absolute path`);
  }
  return `${value}`;
}

function setupStep(order: 1 | 2 | 3, intent: SetupMaintenanceIntent): SetupMaintenancePlanStep {
  return Object.freeze({ order, intent, executable: false });
}

export function createSetupMaintenancePlan(input: Readonly<SetupMaintenancePlanInput>): SetupMaintenancePlan {
  const steps = Object.freeze([
    setupStep(1, "stage"),
    setupStep(2, "verify"),
    setupStep(3, "activate"),
  ]);
  return Object.freeze({
    schema: MAINTENANCE_PLAN_SCHEMA,
    operation: "setup",
    executable: false,
    packageRoot: copyAbsolutePath(input.packageRoot, "packageRoot"),
    prefix: copyAbsolutePath(input.prefix, "prefix"),
    home: copyAbsolutePath(input.home, "home"),
    steps,
  });
}

// La vista de terminal sólo proyecta datos; la salida JSON contractual se conserva.
export function maintenancePathText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "�");
}

export function renderSetupMaintenancePlan(plan: SetupMaintenancePlan): string {
  return [
    "Vista previa de instalación · sin cambios", "",
    "1. Preparar una versión firmada y comprobar su origen.",
    "2. Verificar los archivos y que la versión responde antes de activarla.",
    "3. Activar sólo en una operación de instalación separada.", "",
    "Programa: " + maintenancePathText(path.join(plan.prefix, "install")),
    "Carpeta de datos elegida: " + maintenancePathText(plan.home), "",
    "La vista previa no instala ni descarga nada. Para instalar, necesitas",
    "una carpeta firmada y una clave pública comprobada por separado:",
    "  asen managed install --bundle <carpeta absoluta> --trust-anchor <clave pública absoluta> --yes",
  ].join("\n") + "\n";
}
