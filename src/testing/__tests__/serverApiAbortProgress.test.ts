import Anu from '../../index';
import type { ApiRequestOptions } from '../../index';
import { installFakeXHR, requests, restoreXHR } from './fakeXHR';

const file = new File(['a'], 'a.txt');
const abortError = { name: 'AbortError', status: 0, response: null };

const calls: [string, (options: ApiRequestOptions) => Promise<unknown>][] = [
    ['get', options => Anu.ServerAPI.get('/x', undefined, options)],
    ['post', options => Anu.ServerAPI.post('/x', { a: 1 }, options)],
    ['put', options => Anu.ServerAPI.put('/x', { a: 1 }, options)],
    ['delete', options => Anu.ServerAPI.delete('/x', undefined, options)],
    ['file', options => Anu.ServerAPI.file('/x', file, undefined, options)]
];

beforeEach(installFakeXHR);

afterEach(() => {
    restoreXHR();
    Anu.ServerAPI.configure({ headers: {} });
});

describe.each(calls)('ServerAPI.%s with a signal', (_method, call) => {
    test('aborting stops the request and rejects', async () => {
        const controller = new AbortController();
        const promise = call({ signal: controller.signal });
        controller.abort();

        expect(requests[0].aborted).toBe(true);
        await expect(promise).rejects.toBeInstanceOf(Error);
        await expect(promise).rejects.toMatchObject(abortError);
    });

    test('an already aborted signal rejects without sending', async () => {
        const controller = new AbortController();
        controller.abort();

        await expect(call({ signal: controller.signal })).rejects.toMatchObject(abortError);
        expect(requests.filter(({ sentArgs }) => sentArgs !== null)).toHaveLength(0);
    });

    test('the signal is released once the request is finished', async () => {
        const controller = new AbortController();
        const remove = jest.spyOn(controller.signal, 'removeEventListener');
        const promise = call({ signal: controller.signal });
        requests[0].respond(200);
        controller.abort();

        await expect(promise).resolves.toMatchObject({ status: 200 });
        expect(remove).toHaveBeenCalledTimes(1);
        expect(requests[0].aborted).toBe(false);
    });
});

test('a signal aborted by the headers function sends nothing', async () => {
    const controller = new AbortController();
    Anu.ServerAPI.configure({
        headers: () => {
            controller.abort();

            return {};
        }
    });

    await expect(Anu.ServerAPI.get('/x', undefined, { signal: controller.signal })).rejects.toMatchObject(abortError);
    expect(requests[0].sentArgs).toBeNull();
});

describe('ServerAPI.file onProgress', () => {
    test('reports rising values and ends with 1 on success', async () => {
        const onProgress = jest.fn();
        const promise = Anu.ServerAPI.file('/x', file, undefined, { onProgress });

        requests[0].progress(25, 100);
        requests[0].progress(25, 100);
        requests[0].progress(10, 100);
        requests[0].progress(75, 100);
        requests[0].progress(100, 100);
        expect(onProgress.mock.calls).toEqual([[0.25], [0.75]]);

        requests[0].respond(201);
        await promise;
        expect(onProgress.mock.calls).toEqual([[0.25], [0.75], [1]]);
    });

    test('reports 1 before the then callbacks run', async () => {
        const order: string[] = [];
        const promise = Anu.ServerAPI.file('/x', file, undefined, { onProgress: value => order.push(`${value}`) });
        const done = promise.then(() => order.push('then'));
        requests[0].respond(200);
        await done;

        expect(order).toEqual(['1', 'then']);
    });

    test('does not report 1 when the server rejects the upload', async () => {
        const onProgress = jest.fn();
        const promise = Anu.ServerAPI.file('/x', file, undefined, { onProgress });
        requests[0].progress(50, 100);
        requests[0].progress(100, 100);
        requests[0].respond(413);

        await expect(promise).rejects.toMatchObject({ status: 413 });
        expect(onProgress.mock.calls).toEqual([[0.5]]);
    });

    test('ignores events without a known length', () => {
        const onProgress = jest.fn();
        Anu.ServerAPI.file('/x', file, undefined, { onProgress });
        requests[0].progress(10, 0, false);

        expect(onProgress).not.toHaveBeenCalled();
    });

    test('attaches no upload listener without onProgress', () => {
        Anu.ServerAPI.file('/x', file);

        expect(requests[0].upload.onprogress).toBeNull();
    });
});
