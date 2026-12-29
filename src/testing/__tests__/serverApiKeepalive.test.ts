import Anu from '../../index';
import { render } from '../index';
import { installFakeXHR, requests, restoreXHR } from './fakeXHR';

const fetchMock = jest.fn();

const installFetch = (): void => {
    class FakeRequest {}
    Object.defineProperty(FakeRequest.prototype, 'keepalive', { value: false });
    (window as any).fetch = fetchMock;
    (window as any).Request = FakeRequest;
};

const respondWith = (status: number, body = '') =>
    fetchMock.mockResolvedValue({ status, text: () => Promise.resolve(body) });

beforeEach(() => {
    installFakeXHR();
    installFetch();
    fetchMock.mockReset();
    respondWith(200, '{"ok":1}');
});

afterEach(() => {
    restoreXHR();
    delete (window as any).fetch;
    delete (window as any).Request;
    Anu.ServerAPI.configure({ baseURL: '', headers: {} });
});

describe('ServerAPI.post with keepalive', () => {
    test('uses a keepalive fetch with the same URL, headers and body as the XHR', async () => {
        Anu.ServerAPI.configure({ baseURL: '/app', headers: () => ({ 'X-CSRF-Token': 't' }) });
        const options = { headers: { 'X-Request-Id': '1' } };
        const result = await Anu.ServerAPI.post('/a b', { a: 1 }, { ...options, keepalive: true });
        Anu.ServerAPI.post('/a b', { a: 1 }, options);

        const [url, init] = fetchMock.mock.calls[0];
        const [xhr] = requests;
        const lowerCased = Object.keys(init.headers).reduce<Record<string, string>>(
            (all, name) => ({ ...all, [name.toLowerCase()]: init.headers[name] }),
            {}
        );

        expect(result).toEqual({ status: 200, response: { ok: 1 } });
        expect(init).toMatchObject({ method: 'POST', keepalive: true });
        expect([url, lowerCased, init.body]).toEqual([xhr.url, xhr.headers, xhr.sentArgs![0]]);
        expect(lowerCased).toHaveProperty('x-csrf-token', 't');
        expect(requests).toHaveLength(1);
    });

    test('does not send common headers to another origin', async () => {
        Anu.ServerAPI.configure({ headers: { 'X-CSRF-Token': 't' } });
        await Anu.ServerAPI.post('https://other.example/x', { a: 1 }, { keepalive: true });

        expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('X-CSRF-Token');
    });

    test('rejects the same way as the XHR', async () => {
        respondWith(422, '{"error":1}');
        await expect(Anu.ServerAPI.post('/x', {}, { keepalive: true })).rejects.toMatchObject({
            message: 'The request failed with status 422.',
            status: 422,
            response: { error: 1 }
        });

        fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(Anu.ServerAPI.post('/x', {}, { keepalive: true })).rejects.toMatchObject({
            message: 'The request failed: no response was received.',
            status: 0
        });
    });

    test('can be aborted', async () => {
        const controller = new AbortController();
        fetchMock.mockImplementation(
            () => new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error())))
        );
        const promise = Anu.ServerAPI.post('/x', {}, { keepalive: true, signal: controller.signal });
        controller.abort();
        await expect(promise).rejects.toMatchObject({ name: 'AbortError', status: 0 });

        fetchMock.mockClear();
        await expect(
            Anu.ServerAPI.post('/x', {}, { keepalive: true, signal: controller.signal })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test.each<[string, () => void, unknown]>([
        ['fetch is missing', () => delete (window as any).fetch, { a: 1 }],
        ['keepalive is not supported', () => ((window as any).Request = class {}), { a: 1 }],
        ['the body is over the 64 KiB limit', () => {}, { a: 'á'.repeat(33 * 1024) }]
    ])('falls back to the XHR when %s', (_name, prepare, data) => {
        prepare();
        Anu.ServerAPI.post('/x', data, { keepalive: true });

        expect(fetchMock).not.toHaveBeenCalled();
        expect(requests[0].sentArgs).toEqual([JSON.stringify(data)]);
    });
});

describe('ServerAPI.post with several keepalive requests', () => {
    const large = { a: 'a'.repeat(40 * 1024) };

    test('falls back to the XHR while the running ones leave no room', async () => {
        let finish: (response: unknown) => void = () => {};
        fetchMock.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
        const first = Anu.ServerAPI.post('/x', large, { keepalive: true });
        Anu.ServerAPI.post('/x', large, { keepalive: true });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(requests).toHaveLength(1);

        await Anu.ServerAPI.post('/x', { a: 1 }, { keepalive: true });
        expect(fetchMock).toHaveBeenCalledTimes(2);

        finish({ status: 200, text: () => Promise.resolve('') });
        await first;
        await Anu.ServerAPI.post('/x', large, { keepalive: true });
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(requests).toHaveLength(1);
    });

    test('a failed request gives its room back, and it is not sent again', async () => {
        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await expect(Anu.ServerAPI.post('/x', large, { keepalive: true })).rejects.toMatchObject({
            reason: 'network'
        });
        expect(requests).toHaveLength(0);

        await Anu.ServerAPI.post('/x', large, { keepalive: true });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(requests).toHaveLength(0);
    });
});

describe('Anulytics page leave event', () => {
    const leave = () => {
        const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
        window.matchMedia = jest.fn(() => ({ matches: false })) as any;
        render(
            Anu.createElement(Anu.Anulytics.Provider, {
                enabled: true,
                batchSize: 1,
                analyticsUrl: '/analytics',
                userData: { id: 7 },
                onSuccess: () => {},
                onFail: () => {}
            })
        );
        visibility.mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        visibility.mockRestore();
    };

    test('is sent with keepalive like the others, in the common body format', () => {
        leave();
        const [[first], [last]] = fetchMock.mock.calls.map(([, { body }]) => JSON.parse(body));

        expect(requests).toHaveLength(0);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(Object.keys(first)).toEqual(['startDate', 'user', 'initialization']);
        expect(Object.keys(last)).toEqual(['startDate', 'user', 'pageLeave', 'system']);
        expect([last.startDate, last.user]).toEqual([first.startDate, first.user]);
        expect(Object.keys(last.pageLeave)).toEqual(Object.keys(first.initialization));
    });

    test('uses the XHR where keepalive is not available', () => {
        delete (window as any).fetch;
        leave();

        expect(JSON.parse(requests[1].sentArgs![0] as string)[0]).toHaveProperty('pageLeave');
    });
});
