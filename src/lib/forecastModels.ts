import type { ModelForecast } from "./types";

export type ModelId = ModelForecast["model"];
export const modelIds = ["ecmwf", "aifs", "icon", "gfs"] as const;
export const fallbackOrder: ModelId[] = ["icon", "ecmwf", "aifs", "gfs"];
export const modelNames = { ecmwf: "ECMWF", aifs: "AIFS AI", icon: "ICON", gfs: "GFS" };

export function parseDisabledModels(value: unknown): ModelId[] {
  const ids = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : [];
  return modelIds.filter((id) => ids.includes(id));
}

export function modelLabel(model: ModelForecast, label = modelNames[model.model]) {
  return model.referenceOnly ? label + "（参考）" : label;
}
