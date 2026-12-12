// Declarations isolated from fixed Release 1faf2a03; no business runtime or data.


export const isSlaDurationMinutes = (value: unknown): value is number => typeof value === "number"
  && Number.isFinite(value) && value > 0 && value <= 525600
  && Math.round(value * 60000) >= 1
  && Math.abs(value * 60000 - Math.round(value * 60000)) < 0.00001;
