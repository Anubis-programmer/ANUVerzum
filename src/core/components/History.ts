import { createElement, cloneElement, Children, isValidElement } from '../elements';
import { Component } from './Component';
import { trackRouteChange } from './AnulyticsProvider';
import { AnuElement, Props, ComponentConstructor, FunctionComponent } from '../elements';
import { isNotNullish } from '../../misc/utils';
import scroll from '../scroll';

export interface RouteMatch {
    path: string | null;
    url: string;
    isExact: boolean;
    params: Record<string, string>;
}

export interface HistoryRouteProps extends Props {
    path?: string;
    exact?: boolean;
    component?: ComponentConstructor | FunctionComponent;
    render?: (opts: { match: RouteMatch }) => AnuElement | null;
    computedMatch?: RouteMatch | null;
}

export interface HistoryLinkProps extends Props {
    to: string;
    replace?: boolean;
    ariaLabel?: string;
}

export interface HistoryRedirectProps extends Props {
    to: string;
    push?: boolean;
}

const instances: Component[] = [];

const register = (comp: Component): void => {
    instances.push(comp);
};

const unregister = (comp: Component): void => {
    const index = instances.indexOf(comp);

    if (index >= 0) {
        instances.splice(index, 1);
    }
};

const hasHistoryAPI =
    typeof window !== 'undefined' &&
    typeof window.history !== 'undefined' &&
    typeof window.history.pushState === 'function';

export type RouterMode = 'history' | 'hash';

export interface RouterConfig {
    mode: RouterMode;
    basename: string;
    scroll: boolean;
}

const config: RouterConfig = { mode: 'history', basename: '', scroll: false };

const normalizeBasename = (basename: string): string => {
    if (!basename || basename === '/') {
        return '';
    }

    const prefixed = basename.startsWith('/') ? basename : `/${basename}`;

    return prefixed.endsWith('/') ? prefixed.slice(0, -1) : prefixed;
};

const getFragment = (): string => window.location.href.split('#')[config.mode === 'hash' ? 2 : 1] || '';

const configure = (options: Partial<RouterConfig>): void => {
    if (isNotNullish(options.mode)) {
        config.mode = options.mode;
    }

    if (isNotNullish(options.basename)) {
        config.basename = normalizeBasename(options.basename);
    }

    if (isNotNullish(options.scroll)) {
        config.scroll = options.scroll;

        if (options.scroll) {
            scroll.enable(getFragment());
        } else {
            scroll.disable();
        }
    }
};

const getRawLocation = (): string => {
    if (config.mode === 'hash') {
        return window.location.hash.slice(1).split(/[?#]/)[0] || '/';
    }

    return window.location.pathname;
};

const decodeSegment = (segment: string): string => {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
};

const normalizeSegment = (segment: string): string => encodeURIComponent(decodeSegment(segment));

const normalizePath = (path: string): string => path.split('/').map(normalizeSegment).join('/');

const stripBasename = (pathname: string): string => {
    const { basename } = config;

    if (!basename) {
        return pathname;
    }

    const normalizedPathname = normalizePath(pathname);
    const normalizedBasename = normalizePath(basename);

    if (normalizedPathname === normalizedBasename) {
        return '/';
    }

    if (normalizedPathname.startsWith(`${normalizedBasename}/`)) {
        return `/${pathname.split('/').slice(basename.split('/').length).join('/')}`;
    }

    return pathname;
};

const getCurrentPath = (): string => stripBasename(getRawLocation());

const getConfig = (): Readonly<RouterConfig> => ({ ...config });

export type HistoryListener = (path: string) => void;

const listeners = new Set<HistoryListener>();

const notifySubscribers = (): void => {
    const path = getCurrentPath();

    [...listeners].forEach((listener) => listener(path));
};

const handleExternalNavigation = (): void => notifySubscribers();

const subscribe = (listener: HistoryListener): (() => void) => {
    if (listeners.size === 0 && typeof window !== 'undefined') {
        window.addEventListener('popstate', handleExternalNavigation);
        window.addEventListener('hashchange', handleExternalNavigation);
    }

    listeners.add(listener);

    return (): void => {
        listeners.delete(listener);

        if (listeners.size === 0 && typeof window !== 'undefined') {
            window.removeEventListener('popstate', handleExternalNavigation);
            window.removeEventListener('hashchange', handleExternalNavigation);
        }
    };
};

const withBasename = (path: string): string => (config.basename ? `${config.basename}${path}` : path);

const buildHref = (to: string): string => {
    const target = withBasename(to);

    return config.mode === 'hash' ? `#${target}` : target;
};

let lastHref = typeof window !== 'undefined' ? window.location.href : '';

const trackLocation = (): void => {
    lastHref = window.location.href;
    trackRouteChange(getCurrentPath());
};

const withoutFragment = (href: string): string => href.split('#')[0];

const handleBrowserNavigation = ({ type }: Event): void => {
    const { href } = window.location;
    const isAlreadyTracked = type === 'hashchange' && href === lastHref;
    const isRepeatedAnchor = href === lastHref && href.includes('#') && window.history.state === null;
    const isAnchorJump =
        config.mode === 'history' &&
        withoutFragment(href) === withoutFragment(lastHref) &&
        (href !== lastHref || isRepeatedAnchor);

    if (type === 'popstate') {
        scroll.enterExistingEntry(config.mode === 'hash', getFragment());
    }

    if (isAlreadyTracked || isAnchorJump) {
        lastHref = href;

        return;
    }

    trackLocation();
};

if (typeof window !== 'undefined') {
    window.addEventListener('popstate', handleBrowserNavigation);
    window.addEventListener('hashchange', handleBrowserNavigation);
}

const navigate = (to: string, replace?: boolean): void => {
    if (hasHistoryAPI) {
        const href = buildHref(to);

        if (replace) {
            history.replaceState(scroll.createEntryState(replace), '', href);
        } else {
            scroll.leaveEntry();
            history.pushState(scroll.createEntryState(), '', href);
            scroll.enterNewEntry(getFragment());
        }

        trackLocation();
    } else {
        console.warn('History API not available - running in non-browser environment');
    }

    instances.forEach((instance) => {
        instance.setState();
    });

    notifySubscribers();
};

const historyPush = (path: string): void => navigate(path, false);

const historyReplace = (path: string): void => navigate(path, true);

interface CompiledPath {
    regex: RegExp;
    keys: string[];
}

const compilePath = (path: string, exact: boolean): CompiledPath => {
    const keys: string[] = [];
    const segments = path.split('/').filter(Boolean);

    if (segments.length === 0) {
        return { regex: new RegExp(exact ? '^/?$' : '^/'), keys };
    }

    let body = '';

    for (const segment of segments) {
        if (segment === '*') {
            keys.push('*');
            body += '(?:/(.*))?';
        } else if (segment.startsWith(':')) {
            const optional = segment.endsWith('?');
            keys.push(segment.slice(1, optional ? -1 : undefined));
            body += optional ? '(?:/([^/]+))?' : '/([^/]+)';
        } else {
            body += `/${normalizeSegment(segment).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
        }
    }

    const suffix = exact ? '/?$' : '(?=/|$)';

    return { regex: new RegExp(`^${body}${suffix}`), keys };
};

const matchPath = (pathname: string, options: { exact?: boolean; path?: string }): RouteMatch | null => {
    const { exact = false, path } = options;

    if (!path) {
        return {
            path: null,
            url: pathname,
            isExact: true,
            params: {}
        };
    }

    const { regex, keys } = compilePath(path, exact);
    const match = regex.exec(normalizePath(pathname));

    if (!match) {
        return null;
    }

    const url = match[0] === '/' ? '/' : pathname.split('/').slice(0, match[0].split('/').length).join('/');
    const params: Record<string, string> = {};

    keys.forEach((key, index) => {
        if (isNotNullish(match[index + 1])) {
            params[key] = match[index + 1].split('/').map(decodeSegment).join('/');
        }
    });

    return { path, url, isExact: pathname === url, params };
};

const routeMatches = new Map<Component, RouteMatch>();

const setRouteMatch = (route: Component, match: RouteMatch): void => {
    routeMatches.set(route, match);
};

const clearRouteMatch = (route: Component): void => {
    routeMatches.delete(route);
};

const getMergedRouteParams = (): Record<string, string> => {
    const merged: Record<string, string> = {};
    routeMatches.forEach((match) => Object.assign(merged, match.params));

    return merged;
};

class HistoryRoute extends Component<HistoryRouteProps> {
    constructor(props: HistoryRouteProps) {
        super(props);
        this.handlePop = this.handlePop.bind(this);
    }

    componentDidMount(): void {
        window.addEventListener('popstate', this.handlePop);
        window.addEventListener('hashchange', this.handlePop);
        register(this);
    }

    componentWillUnmount(): void {
        unregister(this);
        clearRouteMatch(this);
        window.removeEventListener('popstate', this.handlePop);
        window.removeEventListener('hashchange', this.handlePop);
    }

    handlePop(): void {
        this.setState();
    }

    render(): AnuElement | null {
        const { path, exact, component, render, computedMatch } = this.props;

        const match = computedMatch ?? matchPath(getCurrentPath(), { path, exact });

        if (match !== null) {
            setRouteMatch(this, match);

            if (component) {
                return createElement(component, { match });
            }

            if (render) {
                return render({ match });
            }
        } else {
            clearRouteMatch(this);
        }

        return null;
    }
}

class HistorySwitch extends Component<Props> {
    constructor(props: Props) {
        super(props);
        this.handlePop = this.handlePop.bind(this);
    }

    componentDidMount(): void {
        window.addEventListener('popstate', this.handlePop);
        window.addEventListener('hashchange', this.handlePop);
        register(this);
    }

    componentWillUnmount(): void {
        unregister(this);
        window.removeEventListener('popstate', this.handlePop);
        window.removeEventListener('hashchange', this.handlePop);
    }

    handlePop(): void {
        this.setState();
    }

    render(): AnuElement | null {
        const pathname = getCurrentPath();

        for (const child of Children.toArray(this.props.children)) {
            if (!isValidElement(child)) {
                continue;
            }

            const match = matchPath(pathname, { path: child.props.path, exact: child.props.exact });

            if (match !== null) {
                return cloneElement(child, { computedMatch: match });
            }
        }

        return null;
    }
}

const isModifiedEvent = (event: MouseEvent): boolean =>
    !!(event.metaKey || event.altKey || event.ctrlKey || event.shiftKey);

const shouldProcessLinkClick = (event: MouseEvent, target?: string): boolean =>
    event.button === 0 && (!target || target === '_self') && !isModifiedEvent(event);

class HistoryLink extends Component<HistoryLinkProps> {
    constructor(props: HistoryLinkProps) {
        super(props);
        this.handleClick = this.handleClick.bind(this);
    }

    handleClick(event: MouseEvent): void {
        const { onClick, target, replace, to } = this.props;

        if (typeof onClick === 'function') {
            onClick(event);
        }

        if (!event.defaultPrevented && shouldProcessLinkClick(event, target)) {
            event.preventDefault();
            goTo(to, replace);
        }
    }

    render(): AnuElement {
        const { to, children, ...restProps } = this.props;
        delete restProps.replace;

        return createElement(
            'a',
            {
                href: buildHref(to),
                ...restProps,
                onClick: this.handleClick
            },
            children
        );
    }
}

class HistoryRedirect extends Component<HistoryRedirectProps> {
    componentDidMount(): void {
        const { to, push } = this.props;

        if (push) {
            historyPush(to);
        } else {
            historyReplace(to);
        }
    }

    render(): null {
        return null;
    }
}

export const goTo = (path = '/', replace?: boolean): void => {
    if (replace) {
        historyReplace(path);
    } else {
        historyPush(path);
    }
};

const getRouteParams = (key: string): string | null => getMergedRouteParams()[key] ?? null;

const getAllRouteParamNames = (): string[] => Object.keys(getMergedRouteParams());

const matchCurrentPath = (path: string, options: { exact?: boolean } = {}): RouteMatch | null =>
    matchPath(getCurrentPath(), { path, exact: options.exact });

const History = {
    Link: HistoryLink,
    Redirect: HistoryRedirect,
    Route: HistoryRoute,
    Switch: HistorySwitch,
    configure,
    getConfig,
    getCurrentPath,
    getRouteParams,
    getAllRouteParamNames,
    matchPath: matchCurrentPath,
    subscribe
};

export default History;

export const __testing = {
    reset(): void {
        if (process.env.NODE_ENV !== 'test') {
            return;
        }
        
        instances.length = 0;
        routeMatches.clear();
        listeners.clear();
        config.mode = 'history';
        config.basename = '';
        config.scroll = false;
        scroll.disable();

        if (typeof window !== 'undefined') {
            lastHref = window.location.href;
            window.removeEventListener('popstate', handleExternalNavigation);
            window.removeEventListener('hashchange', handleExternalNavigation);
        }
    }
};
