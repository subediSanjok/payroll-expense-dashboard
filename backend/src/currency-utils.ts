const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));

export function isSupportedCurrencyCode(value: string) {
  return /^[A-Z]{3}$/.test(value) && supportedCurrencies.has(value);
}
