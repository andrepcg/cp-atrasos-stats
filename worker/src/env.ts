export interface Env {
	DB: D1Database;
	ASSETS: Fetcher;
	CP_BASE_URL?: string;
	TRAVEL_API_KEY?: string;
	TRAVEL_CONNECT_ID?: string;
	TRAVEL_CONNECT_SECRET?: string;
	REALTIME_API_KEY?: string;
	REALTIME_CONNECT_ID?: string;
	REALTIME_CONNECT_SECRET?: string;
	USER_AGENT?: string;
	EXPORT_TOKEN?: string;
}
