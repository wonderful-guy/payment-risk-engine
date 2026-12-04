// Synthetic BIN table for the demo and the bundled dataset. These prefixes
// are made up for this project. In production, use your processor's BIN
// data (Stripe, Adyen and others return the issuing country per card).
export const SYNTHETIC_BINS: Record<string, string> = {
  '424242': 'US',
  '431940': 'US',
  '455673': 'US',
  '520082': 'GB',
  '535522': 'GB',
  '492181': 'DE',
  '510510': 'DE',
  '497010': 'FR',
  '513659': 'FR',
  '450875': 'ES',
  '479258': 'NL',
  '526219': 'BR',
  '457173': 'IN',
  '552433': 'SG',
  '458821': 'CA',
  '532610': 'AU',
  '415231': 'NG',
  '548809': 'RO',
};

export function binCountry(bin: string): string | undefined {
  return SYNTHETIC_BINS[bin.slice(0, 6)];
}
