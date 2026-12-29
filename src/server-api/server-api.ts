import { isNotNullish } from '../misc/utils';

let _baseURL = '';
let _headers: ApiHeaders | (() => ApiHeaders) = {};
let _timeout = 0;
const _resolveURL = (url: string): string => (/^https?:\/\//.test(url) ? url : `${_baseURL}${url}`);

export type ApiSuccessResponse<T = any> = { status: number; response: T | null };
export type ApiErrorReason = 'http' | 'network' | 'timeout' | 'abort' | 'invalid';
export type ApiErrorResponse<T = any> = Error & { reason: ApiErrorReason; status: number; response: T | null };

export type ApiHeaders = Record<string, string | null | undefined>;
export type ApiRequestOptions = { headers?: ApiHeaders; signal?: AbortSignal; timeout?: number };
export type ApiPostOptions = ApiRequestOptions & { keepalive?: boolean };
export type ApiFileOptions = ApiRequestOptions & { onProgress?: (fraction: number) => void };
export type ApiConfig = { baseURL?: string; headers?: ApiHeaders | (() => ApiHeaders); timeout?: number };

type SuccessHandler<T> = (result: ApiSuccessResponse<T>) => void;
type ErrorHandler = (result: ApiErrorResponse) => void;

const _parseBody = <T>(body: string): T | null => {
    if (!body) {
        return null;
    }

    try {
        return JSON.parse(body) as T;
    } catch (e) {
        console.error('Invalid JSON response:', (e as Error).message);

        return null;
    }
};

const _createError = (
    reason: ApiErrorReason,
    message: string,
    status = 0,
    response: any = null
): ApiErrorResponse => Object.assign(new Error(message), { reason, status, response });

const _createAbortError = (): ApiErrorResponse =>
    Object.assign(_createError('abort', 'The request was aborted.'), { name: 'AbortError' });

const _createTimeoutError = (): ApiErrorResponse => _createError('timeout', 'The request timed out.');

const _createNetworkError = (): ApiErrorResponse =>
    _createError('network', 'The request failed: no response was received.');

const _toInvalidRequestError = (error: unknown): ApiErrorResponse => {
    if (!(error instanceof Error)) {
        return _createError('invalid', String(error));
    }

    return 'reason' in error
        ? (error as ApiErrorResponse)
        : Object.assign(error, { reason: 'invalid' as const, status: 0, response: null });
};

const _request = <T>(
    execute: (successHandler: SuccessHandler<T>, errorHandler: ErrorHandler) => void
): Promise<ApiSuccessResponse<T>> =>
    new Promise((resolve, reject) => {
        try {
            execute(resolve, reject);
        } catch (error) {
            reject(_toInvalidRequestError(error));
        }
    });

const _settle = <T>(
    status: number,
    body: string,
    successHandler: SuccessHandler<T>,
    errorHandler: ErrorHandler
): void => {
    if (status >= 200 && status < 300) {
        successHandler({ status, response: _parseBody<T>(body) });
    } else {
        errorHandler(_createError('http', `The request failed with status ${status}.`, status, _parseBody(body)));
    }
};

const _setXHR = <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): XMLHttpRequest => {
    const XHR = new XMLHttpRequest();

    XHR.onerror = () => {
        errorHandler(_createNetworkError());
    };
    XHR.ontimeout = () => {
        errorHandler(_createTimeoutError());
    };
    XHR.onabort = () => {
        errorHandler(_createAbortError());
    };
    XHR.onload = () => {
        _settle(XHR.status, XHR.response, successHandler, errorHandler);
    };

    return XHR;
};

const _buildURL = (url: string, params: Record<string, any> = {}): string => {
    const [urlWithoutFragment] = _resolveURL(url).split('#');
    const encodedURL = urlWithoutFragment.replace(/\s/g, encodeURIComponent);
    const query = Object.keys(params)
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
        .join('&');

    if (!query) {
        return encodedURL;
    }

    if (!encodedURL.includes('?')) {
        return `${encodedURL}?${query}`;
    }

    return /[?&]$/.test(encodedURL) ? `${encodedURL}${query}` : `${encodedURL}&${query}`;
};

const _originOf = (url: string): string => new URL(url, document.baseURI).origin;

const _acceptsCommonHeaders = (url: string): boolean => {
    const origin = _originOf(url);

    return origin === window.location.origin || (_baseURL !== '' && origin === _originOf(_baseURL));
};

const _collectHeaders = (
    url: string,
    defaults: ApiHeaders,
    { headers = {} }: ApiRequestOptions
): Map<string, [string, string]> => {
    const collected = new Map<string, [string, string]>();
    const add = (source: ApiHeaders): void => {
        Object.keys(source).forEach(name => {
            const value = source[name];

            if (isNotNullish(value)) {
                collected.set(name.toLowerCase(), [name, value]);
            }
        });
    };

    add(defaults);

    if (_acceptsCommonHeaders(url)) {
        add(typeof _headers === 'function' ? _headers() : _headers);
    }

    add(headers);

    return collected;
};

const _setHeaders = (XHR: XMLHttpRequest, headers: Map<string, [string, string]>): void => {
    headers.forEach(([name, value]) => {
        XHR.setRequestHeader(name, value);
    });
};

const MAX_TIMEOUT = 2 ** 31 - 1;

const _resolveTimeout = ({ timeout }: ApiRequestOptions): number => {
    const limit = timeout ?? _timeout;

    return limit > 0 && limit < Infinity ? Math.min(limit, MAX_TIMEOUT) : 0;
};

const _send = (
    XHR: XMLHttpRequest,
    options: ApiRequestOptions,
    body?: XMLHttpRequestBodyInit
): void => {
    const { signal } = options;

    if (signal) {
        if (signal.aborted) {
            throw _createAbortError();
        }

        const abort = (): void => XHR.abort();

        signal.addEventListener('abort', abort);
        XHR.onloadend = () => signal.removeEventListener('abort', abort);
    }

    XHR.timeout = _resolveTimeout(options);
    XHR.send(body);
};

const _createProgressReporter = (onProgress: (fraction: number) => void): ((fraction: number) => void) => {
    let highest = 0;

    return fraction => {
        if (fraction > highest) {
            highest = fraction;
            onProgress(fraction);
        }
    };
};

const _serverGetAPI =
    (url: string, params?: Record<string, any>, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url, params);
        XHR.open('GET', requestURL, true);
        _setHeaders(XHR, _collectHeaders(requestURL, {}, options));
        _send(XHR, options);
    };

const _toJSON = (data: unknown): string | undefined => (isNotNullish(data) ? JSON.stringify(data) : undefined);

const _jsonHeaders = (body: string | undefined): ApiHeaders =>
    isNotNullish(body) ? { 'Content-type': 'application/json; charset=utf-8' } : {};

const _sendJSON = (
    XHR: XMLHttpRequest,
    url: string,
    body: string | undefined,
    options: ApiRequestOptions
): void => {
    _setHeaders(XHR, _collectHeaders(url, _jsonHeaders(body), options));
    _send(XHR, options, body);
};

const KEEPALIVE_BODY_LIMIT = 64 * 1024;

let _keepAliveBytes = 0;

const _sizeOf = (body = ''): number => new Blob([body]).size;

const _canKeepAlive = (body?: string): boolean =>
    typeof window.fetch === 'function' &&
    typeof window.Request === 'function' &&
    'keepalive' in window.Request.prototype &&
    _keepAliveBytes + _sizeOf(body) <= KEEPALIVE_BODY_LIMIT;

const _sendKeepAlive = <T>(
    url: string,
    body: string | undefined,
    options: ApiRequestOptions,
    successHandler: SuccessHandler<T>,
    errorHandler: ErrorHandler
): void => {
    const { signal } = options;
    const headers: Record<string, string> = {};

    _collectHeaders(url, _jsonHeaders(body), options).forEach(([name, value]) => {
        headers[name] = value;
    });

    if (signal?.aborted) {
        throw _createAbortError();
    }

    const controller = new AbortController();
    const timeout = _resolveTimeout(options);
    const size = _sizeOf(body);
    let failure: ApiErrorResponse | null = null;

    const cancel = (error: ApiErrorResponse): void => {
        failure = failure ?? error;
        controller.abort();
    };
    const abort = (): void => cancel(_createAbortError());
    const timer = timeout > 0 ? setTimeout(() => cancel(_createTimeoutError()), timeout) : null;
    const release = (): void => {
        _keepAliveBytes -= size;
        signal?.removeEventListener('abort', abort);

        if (timer !== null) {
            clearTimeout(timer);
        }
    };

    signal?.addEventListener('abort', abort);

    _keepAliveBytes += size;

    window
        .fetch(url, { method: 'POST', headers, body, signal: controller.signal, keepalive: true })
        .then(response =>
            response.text().then(text => {
                release();
                _settle(response.status, text, successHandler, errorHandler);
            })
        )
        .catch(() => {
            release();
            errorHandler(failure ?? _createNetworkError());
        });
};

const _serverPostAPI =
    (url: string, data: unknown, options: ApiPostOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const requestURL = _buildURL(url);
        const body = _toJSON(data);

        if (options.keepalive && _canKeepAlive(body)) {
            _sendKeepAlive(requestURL, body, options, successHandler, errorHandler);

            return;
        }

        const XHR = _setXHR<T>(successHandler, errorHandler);
        XHR.open('POST', requestURL, true);
        _sendJSON(XHR, requestURL, body, options);
    };

const _serverPutAPI =
    (url: string, data: unknown, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url);
        XHR.open('PUT', requestURL, true);
        _sendJSON(XHR, requestURL, _toJSON(data), options);
    };

const _serverDeleteAPI =
    (url: string, params?: Record<string, any>, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url, params);
        XHR.open('DELETE', requestURL, true);
        _setHeaders(XHR, _collectHeaders(requestURL, {}, options));
        _send(XHR, options);
    };

const _serverFileAPI =
    (url: string, files: File | File[], data: Record<string, any> = {}, options: ApiFileOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        if (!files || (Array.isArray(files) && files.length === 0)) {
            errorHandler(_createError('invalid', 'ServerAPI.file() requires a file or an array of files.'));

            return;
        }

        const reportProgress = options.onProgress ? _createProgressReporter(options.onProgress) : null;
        const XHR = _setXHR<T>(result => {
            successHandler(result);

            if (reportProgress) {
                reportProgress(1);
            }
        }, errorHandler);
        const requestURL = _buildURL(url);
        XHR.open('POST', requestURL, true);

        const headers = _collectHeaders(requestURL, {}, options);
        headers.delete('content-type');
        _setHeaders(XHR, headers);

        const formData = new FormData();
        const formDataFiles = Array.isArray(files) ? files : [files];

        formDataFiles.forEach((file, index) => {
            formData.append(String(index), file);
        });

        formData.append('data', JSON.stringify(data));

        if (reportProgress) {
            XHR.upload.onprogress = ({ lengthComputable, loaded, total }) => {
                if (lengthComputable && loaded < total) {
                    reportProgress(loaded / total);
                }
            };
        }

        _send(XHR, options, formData);
    };

const ServerAPI = {
    configure: ({ baseURL, headers, timeout }: ApiConfig): void => {
        if (isNotNullish(baseURL)) {
            _baseURL = baseURL.replace(/\/$/, '');
        }

        if (isNotNullish(headers)) {
            _headers = headers;
        }

        if (isNotNullish(timeout)) {
            _timeout = timeout;
        }
    },
    get: <T = any>(
        url: string,
        params?: Record<string, any>,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        _request(_serverGetAPI(url, params, options)),
    post: <T = any>(
        url: string,
        data?: unknown,
        options?: ApiPostOptions
    ): Promise<ApiSuccessResponse<T>> =>
        _request(_serverPostAPI(url, data, options)),
    put: <T = any>(
        url: string,
        data?: unknown,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        _request(_serverPutAPI(url, data, options)),
    delete: <T = any>(
        url: string,
        params?: Record<string, any>,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        _request(_serverDeleteAPI(url, params, options)),
    file: <T = any>(
        url: string,
        files: File | File[],
        data?: Record<string, any>,
        options?: ApiFileOptions
    ): Promise<ApiSuccessResponse<T>> =>
        _request(_serverFileAPI(url, files, data, options))
};

export default ServerAPI;
