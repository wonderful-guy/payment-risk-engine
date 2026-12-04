// Public city coordinates (rounded) used to place synthetic customers.
export interface City {
  city: string;
  country: string;
  lat: number;
  lon: number;
}

export const CITIES: readonly City[] = [
  { city: 'New York', country: 'US', lat: 40.71, lon: -74.01 },
  { city: 'Chicago', country: 'US', lat: 41.88, lon: -87.63 },
  { city: 'San Francisco', country: 'US', lat: 37.77, lon: -122.42 },
  { city: 'Austin', country: 'US', lat: 30.27, lon: -97.74 },
  { city: 'Los Angeles', country: 'US', lat: 34.05, lon: -118.24 },
  { city: 'London', country: 'GB', lat: 51.51, lon: -0.13 },
  { city: 'Manchester', country: 'GB', lat: 53.48, lon: -2.24 },
  { city: 'Berlin', country: 'DE', lat: 52.52, lon: 13.4 },
  { city: 'Munich', country: 'DE', lat: 48.14, lon: 11.58 },
  { city: 'Paris', country: 'FR', lat: 48.86, lon: 2.35 },
  { city: 'Lyon', country: 'FR', lat: 45.76, lon: 4.84 },
  { city: 'Madrid', country: 'ES', lat: 40.42, lon: -3.7 },
  { city: 'Amsterdam', country: 'NL', lat: 52.37, lon: 4.9 },
  { city: 'Toronto', country: 'CA', lat: 43.65, lon: -79.38 },
  { city: 'Sydney', country: 'AU', lat: -33.87, lon: 151.21 },
  { city: 'Sao Paulo', country: 'BR', lat: -23.55, lon: -46.63 },
  { city: 'Bengaluru', country: 'IN', lat: 12.97, lon: 77.59 },
  { city: 'Singapore', country: 'SG', lat: 1.35, lon: 103.82 },
  { city: 'Lagos', country: 'NG', lat: 6.52, lon: 3.38 },
  { city: 'Bucharest', country: 'RO', lat: 44.43, lon: 26.1 },
];

/** Where legitimate customers live, weighted toward the merchant's main markets. */
export const HOME_WEIGHTS: Record<string, number> = { US: 40, GB: 14, DE: 12, FR: 10, ES: 5, NL: 5, CA: 7, AU: 4, SG: 3 };

/** Card BINs per issuing country (synthetic, see engine/bins.ts). */
export const BINS_BY_COUNTRY: Record<string, string[]> = {
  US: ['424242', '431940', '455673'],
  GB: ['520082', '535522'],
  DE: ['492181', '510510'],
  FR: ['497010', '513659'],
  ES: ['450875'],
  NL: ['479258'],
  BR: ['526219'],
  IN: ['457173'],
  SG: ['552433'],
  CA: ['458821'],
  AU: ['532610'],
  NG: ['415231'],
  RO: ['548809'],
};

/** Made up first octets per country so synthetic IPs cluster by country. */
export const IP_PREFIX: Record<string, number[]> = {
  US: [23, 34, 68], GB: [51, 81], DE: [46, 85], FR: [62, 90], ES: [83], NL: [77], CA: [99],
  AU: [101], SG: [116], BR: [177], IN: [117], NG: [105], RO: [188],
};
