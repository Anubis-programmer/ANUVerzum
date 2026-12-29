import { Component } from './Component';
import { AnuChild, Props, toChildArray } from '../elements';
import ServerAPI from '../../server-api/server-api';

const EventTypes = {
    INITIALIZATION: 'initialization',
    USER_ACTION: 'userAction',
    STATE_CHANGE: 'stateChange',
    NAVIGATION: 'navigation',
    PAGE_LEAVE: 'pageLeave'
} as const;

export type AnulyticsEventType = (typeof EventTypes)[keyof typeof EventTypes];

type UserActionEvent = {
    type: string;
    pageX?: number;
    pageY?: number;
    target?: {
        id?: string;
        name?: string;
        nodeName?: string;
    };
};

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_BATCH_INTERVAL = 5000;

type TrackedActions = Record<string, string[]>;

type QueuedEvent = { eventType: AnulyticsEventType; body: Record<string, any> };

export interface AnulyticsProviderProps extends Props {
    analyticsUrl: string;
    enabled?: boolean;
    events?: AnulyticsEventType[];
    userData?: Record<string, any>;
    onSuccess: (response: any) => void;
    onFail: (status: number) => void;
    trackedActions?: TrackedActions;
    trackBots?: boolean;
    batchSize?: number;
    batchInterval?: number;
}

const hasOwn = (value: unknown, key: string): value is Record<string, any> =>
    typeof value === 'object' && value !== null && Object.prototype.hasOwnProperty.call(value, key);

const readField = (action: Record<string, any>, path: string): unknown =>
    path.split('.').reduce<unknown>((value, key) => (hasOwn(value, key) ? value[key] : undefined), action);

const pickTrackedFields = (
    action: Record<string, any>,
    trackedActions: TrackedActions
): Record<string, unknown> | null => {
    const paths = hasOwn(trackedActions, action.type) ? trackedActions[action.type] : [];
    const picked: Record<string, unknown> = {};

    paths.forEach((path: string) => {
        const value = readField(action, path);

        if (value !== undefined) {
            picked[path] = value;
        }
    });

    return Object.keys(picked).length > 0 ? picked : null;
};

const _isBot = (): boolean =>
    !!(
        (window as any).phantom ||
        (window as any)._phantom ||
        (window as any).__nightmare ||
        window.navigator.webdriver ||
        (window as any).Cypress
    );

const AnulyticsState = (() => {
    let _provider: { props: AnulyticsProviderProps } | null = null;
    let _startDate = 0;
    let _queue: QueuedEvent[] = [];
    let _timer: ReturnType<typeof setTimeout> | null = null;

    const isTracked = (eventType: AnulyticsEventType): boolean => {
        if (!_provider || _provider.props.enabled !== true) {
            return false;
        }

        const { events, trackBots } = _provider.props;

        if (trackBots !== true && _isBot()) {
            return false;
        }

        return !events || events.indexOf(eventType) > -1;
    };

    const takeQueue = (): QueuedEvent[] => {
        const queue = _queue;
        _queue = [];

        if (_timer !== null) {
            clearTimeout(_timer);
            _timer = null;
        }

        return queue;
    };

    const flush = (keepalive = false): void => {
        const events = takeQueue().filter(({ eventType }) => isTracked(eventType));

        if (!_provider || events.length === 0) {
            return;
        }

        const { analyticsUrl, onSuccess, onFail } = _provider.props;

        ServerAPI.post(
            analyticsUrl,
            events.map(({ body }) => body),
            { keepalive }
        )
            .then(({ response }) => onSuccess(response))
            .catch(({ status }) => onFail(status));
    };

    const enqueue = (eventType: AnulyticsEventType, event: Record<string, any>, extra?: Record<string, any>): void => {
        if (!_provider || !isTracked(eventType)) {
            return;
        }

        const body = { startDate: _startDate, user: _provider.props.userData || {}, [eventType]: event, ...extra };

        try {
            _queue.push({ eventType, body: JSON.parse(JSON.stringify(body)) });
        } catch (error) {
            console.error('Anulytics event dropped, it cannot be sent as JSON:', (error as Error).message);
        }
    };

    const send = (eventType: AnulyticsEventType, event: Record<string, any>): void => {
        enqueue(eventType, event);

        if (!_provider || _queue.length === 0) {
            return;
        }

        const { batchSize = DEFAULT_BATCH_SIZE, batchInterval = DEFAULT_BATCH_INTERVAL } = _provider.props;

        if (document.visibilityState === 'hidden') {
            flush(true);
        } else if (_queue.length >= batchSize) {
            flush();
        } else if (_timer === null) {
            _timer = setTimeout(() => flush(), batchInterval);
        }
    };

    return {
        isTracked,
        start: (provider: { props: AnulyticsProviderProps }): void => {
            flush();
            _provider = provider;
            _startDate = new Date().getTime();

            send(EventTypes.INITIALIZATION, {
                eventType: window.location.pathname,
                timestamp: _startDate,
                properties: {}
            });
        },
        stop: (provider: { props: AnulyticsProviderProps } | null = _provider): void => {
            if (_provider === provider) {
                takeQueue();
                _provider = null;
            }
        },
        sendEvent: send,
        flush,
        sendPageLeave: (event: Record<string, any>, extra: Record<string, any>): void => {
            enqueue(EventTypes.PAGE_LEAVE, event, extra);
            flush(true);
        },
        trackEvent: (
            {
                type,
                pageX = 0,
                pageY = 0,
                target: { id = '', name = '', nodeName = '' } = {}
            }: UserActionEvent,
            rawProps: unknown
        ): void => {
            const scrollTop = document.body.scrollTop || document.documentElement.scrollTop;
            const scrollLeft = document.body.scrollLeft || document.documentElement.scrollLeft;
            const props =
                typeof rawProps === 'object' && !Array.isArray(rawProps) && rawProps !== null
                    ? (rawProps as Record<string, any>)
                    : null;

            send(EventTypes.USER_ACTION, {
                eventType: type,
                timestamp: new Date().getTime(),
                properties: {
                    id,
                    name,
                    nodeName,
                    pageX,
                    pageY,
                    scrollTop,
                    scrollLeft,
                    url: window.location.pathname,
                    props
                }
            });
        },
        trackStateChange: (action: Record<string, any>): void => {
            const trackedFields = pickTrackedFields(action, _provider?.props.trackedActions || {});

            send(EventTypes.STATE_CHANGE, {
                eventType: action.type,
                timestamp: new Date().getTime(),
                properties: {
                    url: window.location.pathname,
                    ...(trackedFields ? { action: trackedFields } : {})
                }
            });
        }
    };
})();

const _isInstalled = (): boolean => {
    if ((window.navigator as any).standalone) {
        return true;
    }

    if (window.matchMedia('(display-mode: standalone)').matches) {
        return true;
    }

    return false;
};

export const trackEvent = (event: UserActionEvent, props?: unknown): void => {
    if (AnulyticsState.isTracked(EventTypes.USER_ACTION)) {
        AnulyticsState.trackEvent(event, props);
    }
};

export const trackStateChange = (action: Record<string, any>): void => {
    if (AnulyticsState.isTracked(EventTypes.STATE_CHANGE)) {
        AnulyticsState.trackStateChange(action);
    }
};

export const trackRouteChange = (path?: string): void => {
    if (AnulyticsState.isTracked(EventTypes.NAVIGATION)) {
        const url = path || window.location.pathname;

        AnulyticsState.sendEvent(EventTypes.NAVIGATION, {
            eventType: url,
            timestamp: new Date().getTime(),
            properties: {}
        });
    }
};

class AnulyticsProvider extends Component<AnulyticsProviderProps> {
    private isStarted = false;

    constructor(props: AnulyticsProviderProps) {
        super(props);
        this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
    }

    componentDidMount(): void {
        this.syncTracking(this.props.enabled === true);

        document.addEventListener('visibilitychange', this.handleVisibilityChange, {
            passive: true
        });
    }

    componentDidUpdate(): void {
        this.syncTracking(this.props.enabled === true);
    }

    componentWillUnmount(): void {
        document.removeEventListener('visibilitychange', this.handleVisibilityChange as EventListener);
        AnulyticsState.flush();
        this.syncTracking(false);
    }

    private syncTracking(enabled: boolean): void {
        if (enabled === this.isStarted) {
            return;
        }

        this.isStarted = enabled;

        if (enabled) {
            AnulyticsState.start(this);
        } else {
            AnulyticsState.stop(this);
        }
    }

    handleVisibilityChange(): void {
        if (document.visibilityState === 'hidden') {
            const url = window.location.pathname;
            let ua: { userAgent: any; mobile: boolean; platform: string };

            if ((window.navigator as any).userAgentData) {
                const { brands, mobile, platform } = (window.navigator as any).userAgentData;

                ua = { userAgent: brands, mobile, platform };
            } else {
                ua = {
                    userAgent: window.navigator.userAgent,
                    mobile: false,
                    platform: ''
                };
            }

            AnulyticsState.sendPageLeave(
                {
                    eventType: url,
                    timestamp: new Date().getTime(),
                    properties: {}
                },
                {
                    system: {
                        referrer: document.referrer || null,
                        innerWidth: window.innerWidth,
                        isMobileAppInstalled: _isInstalled(),
                        userAgentData: ua
                    }
                }
            );
        } else {
            this.setState();
        }
    }

    render(): AnuChild[] {
        return toChildArray(this.props.children);
    }
}

export default AnulyticsProvider;

export const __testing = {
    reset(): void {
        if (process.env.NODE_ENV !== 'test') {
            return;
        }

        AnulyticsState.stop();
    }
};
