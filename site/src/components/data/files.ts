/** Addresses of everything that is published. Names and formats: data/README.md. */
export const REPO = 'https://github.com/andrepcg/cp-atrasos-stats';
const RAW = 'https://raw.githubusercontent.com/andrepcg/cp-atrasos-stats/main/data';
const RELEASE = `${REPO}/releases/download/dataset`;

const day = (kind: string, date: string, ext: string) => `${RAW}/${kind}/${date.slice(0, 4)}/${date}.${ext}`;
export const dayFiles = (date: string) => ({
	trips: day('trips', date, 'csv'),
	stops: day('stops', date, 'csv.gz'),
	network: day('network', date, 'csv.gz'),
});

export const TRIPS_PARQUET = `${RELEASE}/trips.parquet`;
export const STOPS_PARQUET = `${RELEASE}/stops.parquet`;
export const STATIONS_CSV = `${RAW}/stations.csv`;
export const COLUMN_DOCS = `${REPO}/blob/main/data/README.md`;
