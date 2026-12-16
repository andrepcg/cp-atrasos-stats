export interface Env {
	DB: D1Database;
	ASSETS: Fetcher;
	/** The only secret: bearer token of /export/*. */
	EXPORT_TOKEN?: string;
	/** Local development only: origin of test/stub-cp.ts, which then answers for every upstream. */
	STUB_URL?: string;
}
