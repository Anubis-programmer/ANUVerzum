import Anu from '../../index';
import type { ApiErrorResponse } from '../../index';

const PENDING = Symbol('pending');

let requests: FakeXHR[] = [];

class FakeXHR {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    status = 0;
    response = '';
    method = '';
    url = '';
    headers: Record<string, string> = {};
    sentArgs: unknown[] | null = null;

    constructor() {
        requests.push(this);
    }

    open(method: string, url: string): void {
        this.method = method;
        this.url = url;
    }

    setRequestHeader(name: string, value: string): void {
        this.headers[name.toLowerCase()] = value;
    }

    send(...args: unknown[]): void {
        this.sentArgs = args;
    }

    respond(status: number, response = ''): void {
        this.status = status;
        this.response = response;
        this.onload!();
    }
}

const outcomeOf = (promise: Promise<unknown>): Promise<unknown> =>
    Promise.race([
        promise.then(
            value => ({ resolved: value }),
            reason => ({ rejected: reason })
        ),
        new Promise(resolve => setTimeout(() => resolve(PENDING), 0))
    ]);

describe('ServerAPI promises always settle', () => {
    const originalXHR = window.XMLHttpRequest;

    beforeEach(() => {
        requests = [];
        window.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
    });

    afterEach(() => {
        window.XMLHttpRequest = originalXHR;
    });

    test.each([200, 204, 226, 250, 299])('status %i resolves', async status => {
        const promise = Anu.ServerAPI.get('/x');
        requests[0].respond(status, '{"a":1}');

        expect(await outcomeOf(promise)).toEqual({ resolved: { status, response: { a: 1 } } });
    });

    test.each([0, 199, 300, 304, 404, 419, 430, 500, 509, 520, 599])('status %i rejects with that status', async status => {
        const promise = Anu.ServerAPI.get('/x');
        requests[0].respond(status);

        expect(await outcomeOf(promise)).toEqual({ rejected: { status, response: null } });
    });

    describe('error response body', () => {
        type FormError = { error: { fields: Record<string, string> } };

        let consoleSpy: jest.SpyInstance;

        beforeEach(() => {
            consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        });

        afterEach(() => consoleSpy.mockRestore());

        test('is parsed and passed to the rejection', async () => {
            const promise = Anu.ServerAPI.post('/x', { a: 1 });
            requests[0].respond(422, '{"error":{"fields":{"name":"required"}}}');

            const failure: ApiErrorResponse<FormError> = await promise.then(
                () => Promise.reject(new Error('expected a rejection')),
                reason => reason
            );

            expect(failure.status).toBe(422);
            expect(failure.response?.error.fields.name).toBe('required');
        });

        test.each(['', '<html><body>Bad Gateway</body></html>'])('%p rejects with a null response', async body => {
            const promise = Anu.ServerAPI.get('/x');

            expect(() => requests[0].respond(502, body)).not.toThrow();
            expect(await outcomeOf(promise)).toEqual({ rejected: { status: 502, response: null } });
        });

        test.each(['onerror', 'ontimeout'] as const)('%s rejects with status 0 and a null response', async handler => {
            const promise = Anu.ServerAPI.get('/x');
            requests[0][handler]!();

            expect(await outcomeOf(promise)).toEqual({ rejected: { status: 0, response: null } });
        });
    });

    describe.each(['post', 'put'] as const)('%s', method => {
        test.each([undefined, null])('sends a request without a body when data is %p', async data => {
            const promise = Anu.ServerAPI[method]('/x', data);

            expect(requests).toHaveLength(1);
            expect(requests[0].method).toBe(method.toUpperCase());
            expect(requests[0].sentArgs).toEqual([]);
            expect(requests[0].headers).toEqual({});

            requests[0].respond(204);
            expect(await outcomeOf(promise)).toEqual({ resolved: { status: 204, response: null } });
        });

        test('data can be omitted', async () => {
            const promise = Anu.ServerAPI[method]('/logout');

            expect(requests[0].url).toBe('/logout');
            expect(requests[0].sentArgs).toEqual([]);

            requests[0].respond(200);
            expect(await outcomeOf(promise)).toEqual({ resolved: { status: 200, response: null } });
        });

        test.each([
            [0, '0'],
            [false, 'false'],
            ['', '""'],
            [{ a: 1 }, '{"a":1}']
        ])('sends %p as JSON', async (data, body) => {
            const promise = Anu.ServerAPI[method]('/x', data);

            expect(requests[0].sentArgs).toEqual([body]);
            expect(requests[0].headers['content-type']).toBe('application/json; charset=utf-8');

            requests[0].respond(200);
            expect(await outcomeOf(promise)).toEqual({ resolved: { status: 200, response: null } });
        });
    });

    test.each([[undefined], [null], [[]]])('file rejects with a clear error when the file is %p', async files => {
        const outcome = (await outcomeOf(Anu.ServerAPI.file('/x', files as unknown as File))) as { rejected: any };

        expect(outcome.rejected).toBeInstanceOf(Error);
        expect(outcome.rejected.message).toMatch(/ServerAPI\.file\(\).*file/);
        expect(outcome.rejected).toMatchObject({ status: 0, response: null });
        expect(requests).toHaveLength(0);
    });

    test('file still uploads a given file', async () => {
        const promise = Anu.ServerAPI.file('/x', new File(['a'], 'a.txt'));
        const [formData] = requests[0].sentArgs as [FormData];

        expect((formData.get('0') as File).name).toBe('a.txt');

        requests[0].respond(201);
        expect(await outcomeOf(promise)).toEqual({ resolved: { status: 201, response: null } });
    });
});
