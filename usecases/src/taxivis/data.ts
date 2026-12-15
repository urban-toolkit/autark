export function assetUrl(filename: string) {
  if (!/^[a-z0-9.-]+$/i.test(filename) || filename === '.' || filename === '..') {
    throw new Error('Invalid TaxiVis data filename.');
  }
  return import.meta.env.BASE_URL + 'data/taxivis/' + filename;
}

export async function readJson<T>(filename: string): Promise<T> {
  const response = await fetch(assetUrl(filename));
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error(`Could not load TaxiVis data file ${filename}.`);
  }
  return response.json();
}
