/**
 * Every failure this library reports. `code` is RevenuRat's own error code
 * when its API sent one (`invalid_cursor`, `purchase_not_found`, …), else one
 * of ours: `missing_signature`, `bad_signature`, `stale_timestamp`,
 * `invalid_event`, `invalid_response`, `http_<status>`.
 */
export declare class RevenuRatError extends Error {
    readonly code: string;
    /** The HTTP status of a failed API call; undefined for webhook and parse errors. */
    readonly status?: number | undefined;
    constructor(code: string, message: string, 
    /** The HTTP status of a failed API call; undefined for webhook and parse errors. */
    status?: number | undefined);
}
