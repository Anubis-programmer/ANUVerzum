import { isNotNullish } from '../misc/utils';

type Position = { left: number; top: number };

type Attempt = () => 'waiting' | 'settled' | 'interrupted';

const ENTRY_KEY = '__anuScrollKey';
const STORAGE_KEY = 'anu-verzum:scroll';
const TIME_LIMIT = 3000;
const SETTLED_FRAMES = 5;
const VISITOR_EVENTS = ['wheel', 'touchmove', 'keydown', 'mousedown'];

let isEnabled = false;
let currentKey = '';
let positions: Record<string, Position | undefined> = {};
let previousRestoration: ScrollRestoration = 'auto';
let stopMoving: (() => void) | null = null;

const createKey = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const readPosition = (): Position => ({ left: window.scrollX, top: window.scrollY });

const isAt = ({ left, top }: Position): boolean =>
    Math.abs(window.scrollX - left) <= 1 && Math.abs(window.scrollY - top) <= 1;

const canReach = ({ left, top }: Position): boolean => {
    const { scrollWidth, clientWidth, scrollHeight, clientHeight } =
        document.scrollingElement || document.documentElement;

    return scrollWidth - clientWidth >= left - 1 && scrollHeight - clientHeight >= top - 1;
};

const scrollToPosition = (position: Position): void => window.scrollTo({ ...position, behavior: 'instant' });

const readEntryKey = (): string | null => {
    const key = window.history.state?.[ENTRY_KEY];

    return typeof key === 'string' ? key : null;
};

const canHoldKey = (state: unknown): boolean =>
    !isNotNullish(state) || Object.prototype.toString.call(state) === '[object Object]';

const markEntry = (position = readPosition()): void => {
    const { state } = window.history;
    currentKey = createKey();

    if (canHoldKey(state)) {
        window.history.replaceState({ ...state, [ENTRY_KEY]: currentKey }, '');
        positions[currentKey] = position;
    }
};

const savePosition = (): void => {
    const position = stopMoving ? positions[currentKey] : readPosition();
    const key = readEntryKey();

    if (key === null) {
        markEntry(position);
    } else if (key === currentKey) {
        positions[currentKey] = position;
    }
};

const move = (attempt: Attempt, onTimeLimit?: () => void): void => {
    stopMoving?.();

    const startedAt = Date.now();
    let settledFrames = 0;
    let frame = 0;
    const { style } = document.documentElement;
    const previousAnchor = style.getPropertyValue('overflow-anchor');
    style.setProperty('overflow-anchor', 'none');

    const stop = (): void => {
        style.setProperty('overflow-anchor', previousAnchor);
        cancelAnimationFrame(frame);
        VISITOR_EVENTS.forEach(type => window.removeEventListener(type, finish, true));
        stopMoving = null;
    };
    const finish = (): void => {
        stop();
        savePosition();
    };
    const step = (): void => {
        const result = attempt();
        const isOverTime = Date.now() - startedAt >= TIME_LIMIT;
        settledFrames = result === 'settled' ? settledFrames + 1 : 0;

        if (result === 'waiting' && isOverTime) {
            onTimeLimit?.();
        }

        if (result === 'interrupted' || settledFrames >= SETTLED_FRAMES || isOverTime) {
            finish();
        } else {
            frame = requestAnimationFrame(step);
        }
    };

    stopMoving = stop;
    VISITOR_EVENTS.forEach(type => window.addEventListener(type, finish, { capture: true, passive: true }));
    frame = requestAnimationFrame(step);
};

const moveToPosition = (position: Position): void => {
    let wasThere = false;

    move(() => {
        if (isAt(position)) {
            wasThere = true;

            return 'settled';
        }

        if (!canReach(position)) {
            wasThere = false;

            return 'waiting';
        }

        if (wasThere) {
            return 'interrupted';
        }

        scrollToPosition(position);
        wasThere = true;

        return 'settled';
    }, () => scrollToPosition(position));
};

const decodeFragment = (fragment: string): string => {
    try {
        return decodeURIComponent(fragment);
    } catch {
        return fragment;
    }
};

const findFragmentTarget = (fragment: string): HTMLElement | null =>
    document.getElementById(decodeFragment(fragment)) || document.getElementById(fragment);

const moveToFragment = (fragment: string): void => {
    let target: HTMLElement | null | undefined;
    let reached: Position | null = null;

    move(() => {
        const found = findFragmentTarget(fragment);

        if (found !== target) {
            target = found;

            if (found) {
                found.scrollIntoView({ behavior: 'instant' });
            } else {
                scrollToPosition({ left: 0, top: 0 });
            }

            reached = readPosition();
        } else if (found && reached && !isAt(reached) && canReach(reached)) {
            return 'interrupted';
        }

        return found ? 'settled' : 'waiting';
    });
};

const moveToNewPage = (fragment: string): void => {
    positions[currentKey] = { left: 0, top: 0 };

    if (fragment) {
        moveToFragment(fragment);
    } else {
        moveToPosition({ left: 0, top: 0 });
    }
};

const loadPositions = (): void => {
    try {
        positions = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
        positions = {};
    }
};

const storePositions = (): void => {
    savePosition();

    try {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
    } catch {
        return;
    }
};

const enable = (fragment: string): void => {
    if (isEnabled || typeof window === 'undefined') {
        return;
    }

    isEnabled = true;
    previousRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    window.addEventListener('scroll', savePosition, { passive: true });
    window.addEventListener('pagehide', storePositions);
    loadPositions();

    const key = readEntryKey();
    const position = key ? positions[key] : null;

    if (key) {
        currentKey = key;
    } else {
        markEntry();
    }

    if (position) {
        moveToPosition(position);
    } else if (fragment) {
        moveToFragment(fragment);
    }
};

const disable = (): void => {
    if (!isEnabled) {
        return;
    }

    stopMoving?.();
    isEnabled = false;
    positions = {};
    window.history.scrollRestoration = previousRestoration;
    window.removeEventListener('scroll', savePosition);
    window.removeEventListener('pagehide', storePositions);
};

const createEntryState = (replace?: boolean): Record<string, string> => {
    if (!isEnabled) {
        return {};
    }

    if (replace) {
        savePosition();
    }

    return { [ENTRY_KEY]: replace ? currentKey : createKey() };
};

const leaveEntry = (): void => {
    if (isEnabled) {
        savePosition();
    }
};

const enterNewEntry = (fragment: string): void => {
    const key = isEnabled ? readEntryKey() : null;

    if (key) {
        currentKey = key;
        moveToNewPage(fragment);
    }
};

const enterExistingEntry = (isNewPage: boolean, fragment: string): void => {
    if (!isEnabled) {
        return;
    }

    stopMoving?.();

    const key = readEntryKey();

    if (key) {
        currentKey = key;
        const position = positions[key];

        if (isNotNullish(position)) {
            moveToPosition(position);
        }

        return;
    }

    markEntry();

    if (isNewPage) {
        moveToNewPage(fragment);
    }
};

const scroll = { enable, disable, createEntryState, leaveEntry, enterNewEntry, enterExistingEntry };

export default scroll;
