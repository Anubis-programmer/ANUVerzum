export const requests: FakeXHR[] = [];

export class FakeXHR {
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
        const key = name.toLowerCase();

        this.headers[key] = key in this.headers ? `${this.headers[key]}, ${value}` : value;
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

const originalXHR = window.XMLHttpRequest;

export const installFakeXHR = (): void => {
    requests.length = 0;
    window.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
};

export const restoreXHR = (): void => {
    window.XMLHttpRequest = originalXHR;
};
