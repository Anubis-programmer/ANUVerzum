import { isNotNullish } from '../misc/utils';

let _baseURL = '';
let _headers: ApiHeaders | (() => ApiHeaders) = {};
const _resolveURL = (url: string): string => (/^https?:\/\//.test(url) ? url : `${_baseURL}${url}`);

export type ApiSuccessResponse<T = any> = { status: number; response: T | null };
export type ApiErrorResponse<T = any> = { status: number; response: T | null };

export type ApiHeaders = Record<string, string | null | undefined>;
export type ApiRequestOptions = { headers?: ApiHeaders };
export type ApiConfig = { baseURL?: string; headers?: ApiHeaders | (() => ApiHeaders) };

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

const _setXHR = <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): XMLHttpRequest => {
    const XHR = new XMLHttpRequest();

    XHR.onerror = () => {
        errorHandler({ status: 0, response: null });
    };
    XHR.ontimeout = () => {
        errorHandler({ status: 0, response: null });
    };
    XHR.onload = () => {
        const { status, response } = XHR;

        if (status >= 200 && status < 300) {
            successHandler({ status, response: _parseBody<T>(response) });
        } else {
            errorHandler({ status, response: _parseBody(response) });
        }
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

const _serverGetAPI =
    (url: string, params?: Record<string, any>, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url, params);
        XHR.open('GET', requestURL, true);
        _setHeaders(XHR, _collectHeaders(requestURL, {}, options));
        XHR.send();
    };

const _sendJSON = (XHR: XMLHttpRequest, url: string, data: unknown, options: ApiRequestOptions): void => {
    const hasData = isNotNullish(data);
    const defaults: ApiHeaders = hasData ? { 'Content-type': 'application/json; charset=utf-8' } : {};

    _setHeaders(XHR, _collectHeaders(url, defaults, options));

    if (hasData) {
        XHR.send(JSON.stringify(data));
    } else {
        XHR.send();
    }
};

const _serverPostAPI =
    (url: string, data: unknown, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url);
        XHR.open('POST', requestURL, true);
        _sendJSON(XHR, requestURL, data, options);
    };

const _serverPutAPI =
    (url: string, data: unknown, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url);
        XHR.open('PUT', requestURL, true);
        _sendJSON(XHR, requestURL, data, options);
    };

const _serverDeleteAPI =
    (url: string, params?: Record<string, any>, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        const requestURL = _buildURL(url, params);
        XHR.open('DELETE', requestURL, true);
        _setHeaders(XHR, _collectHeaders(requestURL, {}, options));
        XHR.send();
    };

const _serverFileAPI =
    (url: string, files: File | File[], data: Record<string, any> = {}, options: ApiRequestOptions = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        if (!files || (Array.isArray(files) && files.length === 0)) {
            errorHandler(
                Object.assign(new Error('ServerAPI.file() requires a file or an array of files.'), {
                    status: 0,
                    response: null
                })
            );

            return;
        }

        const XHR = _setXHR<T>(successHandler, errorHandler);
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
        XHR.send(formData);
    };

const ServerAPI = {
    configure: ({ baseURL, headers }: ApiConfig): void => {
        if (isNotNullish(baseURL)) {
            _baseURL = baseURL.replace(/\/$/, '');
        }

        if (isNotNullish(headers)) {
            _headers = headers;
        }
    },
    get: <T = any>(
        url: string,
        params?: Record<string, any>,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverGetAPI(url, params, options)),
    post: <T = any>(
        url: string,
        data?: unknown,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverPostAPI(url, data, options)),
    put: <T = any>(
        url: string,
        data?: unknown,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverPutAPI(url, data, options)),
    delete: <T = any>(
        url: string,
        params?: Record<string, any>,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverDeleteAPI(url, params, options)),
    file: <T = any>(
        url: string,
        files: File | File[],
        data?: Record<string, any>,
        options?: ApiRequestOptions
    ): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverFileAPI(url, files, data, options))
};

export default ServerAPI;
