/** Every call to an outside service (email, payment gateways) gets a time limit, so a stuck service cannot hold a request until the platform kills it. */
export const REQUEST_TIMEOUT_MS = 8000;
export const timeoutSignal = (ms = REQUEST_TIMEOUT_MS) => AbortSignal.timeout(ms);
