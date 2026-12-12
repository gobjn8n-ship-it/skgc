export interface Env {
  DB: D1Database;
  DATA: R2Bucket;
  ASSETS: Fetcher;
  YOUTUBE_API_KEY: string;
  API_TOKEN: string;
  AUTH_ENABLED?: string;
  DASHBOARD_PASSWORD?: string;
  SESSION_SECRET?: string;
  N8N_WEBHOOK_URL?: string;
}
