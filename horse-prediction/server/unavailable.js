export const UNAVAILABLE = "Data unavailable";

export function missing(reason, source = null) {
  return {
    available: false,
    value: null,
    display: UNAVAILABLE,
    reason: reason || UNAVAILABLE,
    source,
  };
}

export function present(value, source, extra = {}) {
  if (value === null || value === undefined || value === "") {
    return missing("Field not published by source", source);
  }
  return {
    available: true,
    value,
    display: String(value),
    source,
    ...extra,
  };
}

export function displayOf(field) {
  if (!field) return UNAVAILABLE;
  if (typeof field === "string") return field || UNAVAILABLE;
  if (field.available === false) return UNAVAILABLE;
  if (field.display) return field.display;
  if (field.value === null || field.value === undefined || field.value === "") {
    return UNAVAILABLE;
  }
  return String(field.value);
}
