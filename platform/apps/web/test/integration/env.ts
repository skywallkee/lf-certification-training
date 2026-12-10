import { INTEGRATION_URL } from "./db-url.ts";

// Runs in every test worker before the test files load: the app's getDb() reads DATABASE_URL lazily.
if (INTEGRATION_URL) process.env.DATABASE_URL = INTEGRATION_URL;
process.env.BETTER_AUTH_SECRET ??= "integration-secret-0123456789abcdefghijklmnopqrstuvwxyz";
