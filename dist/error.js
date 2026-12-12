/**
 * Every failure this library reports. `code` is RevenuRat's own error code
 * when its API sent one (`invalid_cursor`, `purchase_not_found`, …), else one
 * of ours: `missing_signature`, `bad_signature`, `stale_timestamp`,
 * `invalid_event`, `invalid_response`, `http_<status>`, `timeout` (no full
 * answer within the client's `timeoutMs`), `network` (no answer: refused,
 * DNS, TLS, dropped; the fetch error is the `cause`).
 */
export class RevenuRatError extends Error {
    code;
    status;
    constructor(code, message, 
    /** The HTTP status of a failed API call; undefined for timeout, network, webhook and parse errors. */
    status) {
        super(message);
        this.code = code;
        this.status = status;
        this.name = "RevenuRatError";
    }
}
