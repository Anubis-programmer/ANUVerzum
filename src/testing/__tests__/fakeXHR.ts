export const requests: FakeXHR[] = [];

export class FakeXHR {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    onabort: (() => void) | null = null;
    onloadend: (() => void) | null = null;
    upload: { onprogress: ((event: Partial<ProgressEvent>) => void) | null } = { onprogress: null };
    aborted = false;
    timeout = 0;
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

    send(body?: unknown): void {
        this.sentArgs = body === undefined ? [] : [body];
    }

    abort(): void {
        this.aborted = true;
        this.onabort?.();
        this.onloadend?.();
    }

    progress(loaded: number, total: number, lengthComputable = true): void {
        this.upload.onprogress?.({ loaded, total, lengthComputable });
    }

    respond(status: number, response = ''): void {
        this.status = status;
        this.response = response;
        this.onload!();
        this.onloadend?.();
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
