import Anu from '../../index';
import type { ApiErrorResponse, ApiPostOptions, ApiRequestOptions } from '../../index';
import { type FakeXHR, installFakeXHR, requests, restoreXHR } from './fakeXHR';

const { ServerAPI } = Anu;
const file = new File(['a'], 'a.txt');

const failureOf = (promise: Promise<unknown>): Promise<ApiErrorResponse> =>
    promise.then(
        () => Promise.reject(new Error('expected a rejection')),
        reason => reason
    );

const calls: [string, (options?: ApiRequestOptions) => Promise<unknown>][] = [
    ['get', options => ServerAPI.get('/x', undefined, options)],
    ['post', options => ServerAPI.post('/x', { a: 1 }, options)],
    ['put', options => ServerAPI.put('/x', { a: 1 }, options)],
    ['delete', options => ServerAPI.delete('/x', undefined, options)],
    ['file', options => ServerAPI.file('/x', file, undefined, options)]
];

beforeEach(installFakeXHR);

afterEach(() => {
    restoreXHR();
    ServerAPI.configure({ headers: {}, timeout: 0 });
});

describe.each(calls)('ServerAPI.%s', (_method, call) => {
    test.each<[string, number, (xhr: FakeXHR) => void]>([
        ['http', 503, xhr => xhr.respond(503)],
        ['network', 0, xhr => xhr.onerror!()],
        ['timeout', 0, xhr => xhr.ontimeout!()],
        ['abort', 0, xhr => xhr.abort()]
    ])('rejects with the reason %s', async (reason, status, fail) => {
        const promise = call();
        fail(requests[0]);

        expect(await failureOf(promise)).toMatchObject({ reason, status, response: null });
    });

    test('has no timeout without a setting', () => {
        call();

        expect(requests[0].timeout).toBe(0);
    });

    test('uses the common timeout, which the options override and 0 switches off', () => {
        ServerAPI.configure({ timeout: 5000 });
        call();
        call({ timeout: 100 });
        call({ timeout: 0 });
        call({ timeout: undefined });

        expect(requests.map(({ timeout }) => timeout)).toEqual([5000, 100, 0, 5000]);
    });
});

describe('ServerAPI timeout values', () => {
    test('configure keeps the timeout when it changes other fields', () => {
        ServerAPI.configure({ timeout: 5000 });
        ServerAPI.configure({ headers: {} });
        ServerAPI.get('/x');

        expect(requests[0].timeout).toBe(5000);
    });

    test.each([-1, NaN, Infinity])('%p means no timeout', timeout => {
        ServerAPI.get('/x', undefined, { timeout });

        expect(requests[0].timeout).toBe(0);
    });
});

describe('requests that cannot be sent', () => {
    test('a missing file has the reason invalid', async () => {
        expect(await failureOf(ServerAPI.file('/x', []))).toMatchObject({ reason: 'invalid', status: 0, response: null });
    });

    test('an error thrown while the request is built keeps its type and message', async () => {
        ServerAPI.configure({
            headers: () => {
                throw new RangeError('no token');
            }
        });
        const failure = await failureOf(ServerAPI.get('/x'));

        expect(failure).toBeInstanceOf(RangeError);
        expect(failure).toMatchObject({ message: 'no token', reason: 'invalid', status: 0, response: null });
    });

    test('a thrown value that is not an Error is turned into one', async () => {
        ServerAPI.configure({
            headers: () => {
                throw 'no token';
            }
        });
        const failure = await failureOf(ServerAPI.get('/x'));

        expect(failure).toBeInstanceOf(Error);
        expect(failure).toMatchObject({ message: 'no token', reason: 'invalid' });
    });

    test('an already aborted signal has the reason abort', async () => {
        const controller = new AbortController();
        controller.abort();

        expect(await failureOf(ServerAPI.get('/x', undefined, { signal: controller.signal }))).toMatchObject({
            name: 'AbortError',
            reason: 'abort'
        });
    });
});

describe('ServerAPI.post with keepalive', () => {
    const fetchMock = jest.fn();

    beforeEach(() => {
        class FakeRequest {}
        Object.defineProperty(FakeRequest.prototype, 'keepalive', { value: false });
        (window as any).Request = FakeRequest;
        (window as any).fetch = fetchMock.mockReset().mockImplementation(
            (_url, { signal }) =>
                new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
        );
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
        delete (window as any).fetch;
        delete (window as any).Request;
    });

    const post = (options: ApiPostOptions = {}) => ServerAPI.post('/x', {}, { keepalive: true, ...options });

    test('times out after the common or the own limit', async () => {
        ServerAPI.configure({ timeout: 5000 });
        const settled: string[] = [];
        const common = failureOf(post()).then(({ reason }) => settled.push(`common ${reason}`));
        const own = failureOf(post({ timeout: 100 })).then(({ reason }) => settled.push(`own ${reason}`));

        jest.advanceTimersByTime(100);
        await own;
        expect(settled).toEqual(['own timeout']);

        jest.advanceTimersByTime(4900);
        await common;
        expect(settled).toEqual(['own timeout', 'common timeout']);
    });

    test('0 switches the timeout off', () => {
        ServerAPI.configure({ timeout: 5000 });
        post({ timeout: 0 });

        expect(jest.getTimerCount()).toBe(0);
    });

    test('reports abort, network and http, and leaves no timer behind', async () => {
        const controller = new AbortController();
        const aborted = failureOf(post({ timeout: 5000, signal: controller.signal }));
        controller.abort();
        expect(await aborted).toMatchObject({ reason: 'abort', name: 'AbortError' });

        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        expect(await failureOf(post({ timeout: 5000 }))).toMatchObject({ reason: 'network', status: 0 });

        fetchMock.mockResolvedValueOnce({ status: 500, text: () => Promise.resolve('{"a":1}') });
        expect(await failureOf(post({ timeout: 5000 }))).toMatchObject({ reason: 'http', status: 500, response: { a: 1 } });

        await Promise.resolve();
        expect(jest.getTimerCount()).toBe(0);
    });
});
