import Anu from '../../index';
import type { ApiRequestOptions } from '../../index';
import { installFakeXHR, requests, restoreXHR } from './fakeXHR';

const JSON_TYPE = 'application/json; charset=utf-8';
const file = new File(['a'], 'a.txt');

const calls: [string, (url: string, options?: ApiRequestOptions) => Promise<unknown>][] = [
    ['get', (url, options) => Anu.ServerAPI.get(url, { q: 1 }, options)],
    ['post', (url, options) => Anu.ServerAPI.post(url, { a: 1 }, options)],
    ['put', (url, options) => Anu.ServerAPI.put(url, { a: 1 }, options)],
    ['delete', (url, options) => Anu.ServerAPI.delete(url, { q: 1 }, options)],
    ['file', (url, options) => Anu.ServerAPI.file(url, file, { a: 1 }, options)]
];

describe('ServerAPI request headers', () => {
    beforeEach(installFakeXHR);

    afterEach(() => {
        restoreXHR();
        Anu.ServerAPI.configure({ baseURL: '', headers: {} });
    });

    describe.each(calls)('%s', (_method, call) => {
        test('sends common and per-request headers', () => {
            Anu.ServerAPI.configure({ headers: { 'X-CSRF-Token': 't' } });
            call('/x', { headers: { 'X-Request-Id': '1' } });

            expect(requests[0].headers).toMatchObject({ 'x-csrf-token': 't', 'x-request-id': '1' });
        });

        test('a per-request header replaces the common one, ignoring case', () => {
            Anu.ServerAPI.configure({ headers: { 'X-Token': 'common' } });
            call('/x', { headers: { 'x-tOKEN': 'own' } });

            expect(requests[0].headers['x-token']).toBe('own');
        });

        test('sends only per-request headers to another origin', () => {
            Anu.ServerAPI.configure({ headers: { 'X-CSRF-Token': 't' } });
            call('https://other.example/x', { headers: { 'X-Request-Id': '1' } });

            expect(requests[0].headers).not.toHaveProperty('x-csrf-token');
            expect(requests[0].headers['x-request-id']).toBe('1');
        });
    });

    test('a headers function runs for every request', () => {
        let token = 'first';
        Anu.ServerAPI.configure({ headers: () => ({ 'X-CSRF-Token': token }) });

        Anu.ServerAPI.get('/x');
        token = 'second';
        Anu.ServerAPI.get('/x');

        expect(requests.map(({ headers }) => headers['x-csrf-token'])).toEqual(['first', 'second']);
    });

    test('a headers function does not run for another origin', () => {
        const headers = jest.fn(() => ({ 'X-CSRF-Token': 't' }));
        Anu.ServerAPI.configure({ headers });
        Anu.ServerAPI.get('https://other.example/x');

        expect(headers).not.toHaveBeenCalled();
    });

    test('a throwing headers function rejects the promise and sends nothing', async () => {
        Anu.ServerAPI.configure({
            headers: () => {
                throw new Error('no token');
            }
        });

        await expect(Anu.ServerAPI.get('/x')).rejects.toThrow('no token');
        expect(requests.filter(({ sentArgs }) => sentArgs !== null)).toHaveLength(0);
    });

    test.each([
        ['', '/x', true],
        ['', 'http://localhost/x', true],
        ['', '//other.example/x', false],
        ['', 'http://localhost:8080/x', false],
        ['', 'https://localhost/x', false],
        ['/app', '/x', true],
        ['https://api.example/v1', '/x', true],
        ['https://api.example/v1', 'https://api.example/v2/x', true],
        ['https://api.example/v1', 'http://localhost/x', true],
        ['https://api.example/v1', 'https://other.example/x', false],
        ['https://api.example', '.evil.example/x', false],
        ['https://api.example', '@evil.example/x', false]
    ])('baseURL %p with url %p sends common headers: %p', (baseURL, url, sent) => {
        Anu.ServerAPI.configure({ baseURL, headers: { 'X-CSRF-Token': 't' } });
        Anu.ServerAPI.get(url);

        expect('x-csrf-token' in requests[0].headers).toBe(sent);
    });

    test('configure changes only the fields it is given', () => {
        Anu.ServerAPI.configure({ baseURL: '/app' });
        Anu.ServerAPI.configure({ headers: { 'X-CSRF-Token': 't' } });
        Anu.ServerAPI.configure({ baseURL: '/app2' });
        Anu.ServerAPI.get('/x');

        expect(requests[0].url).toBe('/app2/x');
        expect(requests[0].headers).toEqual({ 'x-csrf-token': 't' });
    });

    test('skips undefined and null values', () => {
        Anu.ServerAPI.configure({ headers: { 'X-CSRF-Token': 't', 'X-Empty': undefined } });
        Anu.ServerAPI.get('/x', undefined, { headers: { 'X-CSRF-Token': undefined, 'X-Null': null } });

        expect(requests[0].headers).toEqual({ 'x-csrf-token': 't' });
    });

    test('the JSON Content-Type can be overridden', () => {
        Anu.ServerAPI.post('/x', { a: 1 }, { headers: { 'content-type': 'application/merge-patch+json' } });

        expect(requests[0].headers).toEqual({ 'content-type': 'application/merge-patch+json' });
    });

    test('file never sets Content-Type, so the multipart boundary is kept', () => {
        Anu.ServerAPI.configure({ headers: { 'Content-Type': 'application/json' } });
        Anu.ServerAPI.file('/x', file, undefined, { headers: { 'content-type': 'multipart/form-data' } });

        expect(requests[0].headers).toEqual({});
    });

    test('calls without options and configured headers are unchanged', () => {
        calls.forEach(([, call]) => call('/x'));

        expect(requests.map(({ headers }) => headers)).toEqual([
            {},
            { 'content-type': JSON_TYPE },
            { 'content-type': JSON_TYPE },
            {},
            {}
        ]);
    });
});
