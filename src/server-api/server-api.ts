import { isNotNullish } from '../misc/utils';

let _baseURL = '';
const _resolveURL = (url: string): string => (/^https?:\/\//.test(url) ? url : `${_baseURL}${url}`);

export type ApiSuccessResponse<T = any> = { status: number; response: T | null };
export type ApiErrorResponse = { status: number; response: null };

type SuccessHandler<T> = (result: ApiSuccessResponse<T>) => void;
type ErrorHandler = (result: ApiErrorResponse) => void;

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
            successHandler({
                status,
                response: response
                    ? (() => {
                          try {
                              return JSON.parse(response) as T;
                          } catch (e) {
                              console.error('Invalid JSON response:', (e as Error).message);

                              return null;
                          }
                      })()
                    : null
            });
        } else {
            errorHandler({ status, response: null });
        }
    };

    return XHR;
};

const _trimUrlFromSpaces = (url: string): string => `${url.replace(/\s/g, '_')}`;

const _serverGetAPI =
    (url: string, params: Record<string, any> = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        let urlWithParams = _trimUrlFromSpaces(url);
        const urlParamKeys = Object.keys(params);

        if (urlParamKeys.length > 0) {
            urlParamKeys.forEach((key, index) => {
                urlWithParams += index === 0 ? `?${encodeURIComponent(key)}=${encodeURIComponent(params[key])}` : `&${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`;
            });
        }

        XHR.open('GET', urlWithParams, true);
        XHR.send();
    };

const _sendJSON = (XHR: XMLHttpRequest, data: unknown): void => {
    if (!isNotNullish(data)) {
        XHR.send();

        return;
    }

    XHR.setRequestHeader('Content-type', 'application/json; charset=utf-8');
    XHR.send(JSON.stringify(data));
};

const _serverPostAPI =
    (url: string, data: unknown) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        XHR.open('POST', url, true);
        _sendJSON(XHR, data);
    };

const _serverPutAPI =
    (url: string, data: unknown) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        XHR.open('PUT', url, true);
        _sendJSON(XHR, data);
    };

const _serverDeleteAPI =
    (url: string, params: Record<string, any> = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        const XHR = _setXHR<T>(successHandler, errorHandler);
        let urlWithParams = _trimUrlFromSpaces(url);
        const urlParamKeys = Object.keys(params);

        if (urlParamKeys.length > 0) {
            urlParamKeys.forEach((key, index) => {
                urlWithParams += index === 0 ? `?${encodeURIComponent(key)}=${encodeURIComponent(params[key])}` : `&${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`;
            });
        }

        XHR.open('DELETE', urlWithParams, true);
        XHR.send();
    };

const _serverFileAPI =
    (url: string, files: File | File[], data: Record<string, any> = {}) =>
    <T>(successHandler: SuccessHandler<T>, errorHandler: ErrorHandler): void => {
        if (!files) {
            errorHandler(
                Object.assign(new Error('ServerAPI.file() requires a file or an array of files.'), {
                    status: 0,
                    response: null
                })
            );

            return;
        }

        const XHR = _setXHR<T>(successHandler, errorHandler);
        XHR.open('POST', url, true);
        const formData = new FormData();
        const formDataFiles = Array.isArray(files) ? files : [files];

        formDataFiles.forEach((file, index) => {
            formData.append(String(index), file);
        });

        formData.append('data', JSON.stringify(data));
        XHR.send(formData);
    };

const ServerAPI = {
    configure: ({ baseURL = '' }: { baseURL?: string }): void => {
        _baseURL = baseURL.replace(/\/$/, '');
    },
    get: <T = any>(url: string, params?: Record<string, any>): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverGetAPI(_resolveURL(url), params)),
    post: <T = any>(url: string, data?: unknown): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverPostAPI(_resolveURL(url), data)),
    put: <T = any>(url: string, data?: unknown): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverPutAPI(_resolveURL(url), data)),
    delete: <T = any>(url: string, params?: Record<string, any>): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverDeleteAPI(_resolveURL(url), params)),
    file: <T = any>(url: string, files: File | File[], data?: Record<string, any>): Promise<ApiSuccessResponse<T>> =>
        new Promise(_serverFileAPI(_resolveURL(url), files, data))
};

export default ServerAPI;
