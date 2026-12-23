// Share the bound formatting functions across components and canvas labels.
const formatter = (maximumFractionDigits: number) =>
  new Intl.NumberFormat('en-US', { maximumFractionDigits }).format;

export const formatInteger = formatter(0);
export const formatShort = formatter(1);
export const formatPrecise = formatter(12);
