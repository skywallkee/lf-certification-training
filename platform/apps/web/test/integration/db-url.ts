/**
 * The integration tests' own database, next to TEST_DATABASE_URL (other packages reset that one in parallel).
 * Undefined when TEST_DATABASE_URL is not set: the integration tests then skip.
 */
export const BASE_URL = process.env.TEST_DATABASE_URL;
export const DB_NAME = "lfct_test_web";
export const INTEGRATION_URL = BASE_URL ? `${BASE_URL.replace(/\/[^/]*$/, "")}/${DB_NAME}` : undefined;
