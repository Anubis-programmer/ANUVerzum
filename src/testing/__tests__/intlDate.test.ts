import Anu from '../../index';
import type { FormatDateOptions } from '../../index';
import { render } from '../index';
import { __testing as intlTesting } from '../../core/components/Intl';

const LONG: FormatDateOptions = { dateStyle: 'long' };
const ZONES = ['Pacific/Pago_Pago', 'America/Los_Angeles', 'UTC', 'Europe/Budapest', 'Pacific/Kiritimati'];

const renderProvider = (locale: string, options?: Record<string, any>): void => {
    render(
        Anu.createElement(
            Anu.Intl.Provider,
            { locale, messages: { [locale]: { id: 'text' } }, options },
            Anu.createElement('span', {}, 'child')
        )
    );
};

describe('Anu.Intl.formatDate', () => {
    let consoleSpy: jest.SpyInstance;

    beforeEach(() => {
        consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        consoleSpy.mockRestore();
        intlTesting.reset();
    });

    test('uses the locale of the Provider, and options.locale overrides it', () => {
        renderProvider('hu');

        expect(Anu.Intl.formatDate('2026-12-29', LONG)).toBe('2026. december 29.');
        expect(Anu.Intl.formatDate('2026-12-29', { ...LONG, locale: 'en-US' })).toBe('December 29, 2026');
        expect(Anu.Intl.formatDate('2026-12-29', { ...LONG, locale: 'en-GB' })).toBe('29 December 2026');
    });

    test('does not mix in the number options of the Provider', () => {
        renderProvider('en-US', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 });

        expect(Anu.Intl.formatDate('2026-12-29')).toBe('12/29/2026');
        expect(consoleSpy).not.toHaveBeenCalled();
    });

    test('accepts a Date, a timestamp and an ISO string with an offset', () => {
        const options: FormatDateOptions = { locale: 'en-GB', timeZone: 'UTC', dateStyle: 'short', timeStyle: 'medium' };
        const timestamp = Date.UTC(2026, 11, 29, 10, 5, 7);

        [
            new Date(timestamp),
            timestamp,
            '2026-12-29T10:05:07Z',
            '2026-12-29T10:05:07.123456Z',
            '2026-12-29T11:05:07+01:00',
            '2026-12-29T11:05:07+0100'
        ].forEach(value => expect(Anu.Intl.formatDate(value, options)).toBe('29/12/2026, 10:05:07'));
    });

    test('reads an ISO string without an offset as local time', () => {
        expect(Anu.Intl.formatDate('2026-12-29T10:05', { locale: 'en-GB', timeStyle: 'short' })).toBe('10:05');
    });

    test.each(ZONES)('keeps the day of a date-only string with timeZone %s', timeZone => {
        expect(Anu.Intl.formatDate('2026-12-29', { ...LONG, locale: 'en-US', timeZone })).toBe('December 29, 2026');
    });

    test('formats a date-only string in UTC, independently of the zone of the machine', () => {
        const formatter = jest.spyOn(globalThis.Intl, 'DateTimeFormat');
        Anu.Intl.formatDate('2026-12-29', { locale: 'en-US' });

        expect(formatter).toHaveBeenCalledWith('en-US', { timeZone: 'UTC' });
        formatter.mockRestore();
    });

    test('options.timeZone moves a point in time', () => {
        const at = (timeZone: string) =>
            Anu.Intl.formatDate('2026-12-29T02:00:00Z', { locale: 'en-US', dateStyle: 'short', timeStyle: 'short', timeZone })
                .replace(/\s/g, ' ');

        expect(at('America/Los_Angeles')).toBe('12/28/26, 6:00 PM');
        expect(at('Europe/Budapest')).toBe('12/29/26, 3:00 AM');
    });

    test.each<[unknown, string]>([
        ['not a date', 'not a date'],
        ['', ''],
        ['hello 1', 'hello 1'],
        ['12/29/2026', '12/29/2026'],
        ['2026-02-30', '2026-02-30'],
        ['2026-02-30T10:00:00Z', '2026-02-30T10:00:00Z'],
        ['2026-13-01', '2026-13-01'],
        ['2026-12-29T25:00:00Z', '2026-12-29T25:00:00Z'],
        [NaN, 'NaN'],
        [Infinity, 'Infinity'],
        [new Date(NaN), 'Invalid Date'],
        [null, 'null'],
        [undefined, 'undefined'],
        [{}, '[object Object]']
    ])('returns the text form of the invalid value %p', (value, text) => {
        expect(Anu.Intl.formatDate(value as string, { locale: 'en-US' })).toBe(text);
    });

    test('an unknown time zone returns the text form and does not throw', () => {
        expect(Anu.Intl.formatDate('2026-12-29T02:00:00Z', { timeZone: 'Mars/Base' })).toBe('2026-12-29T02:00:00Z');
        expect(consoleSpy).toHaveBeenCalledTimes(1);
    });
});
