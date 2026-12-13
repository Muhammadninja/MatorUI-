// @vitest-environment jsdom
/**
 * Routing guards found in the 2026-11-22 routing audit (all reproduced on the
 * simulator before the fix):
 *  - a second Back tap while the screen animates out popped the screen under it
 *    (Settings → Back ×2 landed on Explore);
 *  - `navigate` to a tab from a root-stack screen pushed a second tab navigator;
 *  - a product opened from Garage / Assistant switched to the Explore tab.
 * And 2026-12-12: on an iPhone, Settings → Back landed on Explore and left
 * Settings on the Profile tab — an untargeted GO_BACK bubbled to the tabs.
 * And: a row tapped while the back animation's invisible tail was still running
 * (~150-350ms after it looks settled) was dropped, so rows needed a second tap.
 */
import React from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  calls: [] as string[],
  focused: true,
  canGoBack: true,
  segments: [] as string[],
  stack: {
    type: 'stack',
    key: 'profile-stack',
    index: 1,
    routes: [{ key: 'profile-1' }, { key: 'settings-1' }],
  } as { type: string; key: string; index: number; routes: { key: string }[] },
}));

vi.mock('expo-router', () => ({
  router: {
    back: () => nav.calls.push('back'),
    canGoBack: () => nav.canGoBack,
    replace: (href: string) => nav.calls.push(`replace ${href}`),
    navigate: (href: string) => nav.calls.push(`navigate ${href}`),
    dismissTo: (href: string) => nav.calls.push(`dismissTo ${href}`),
    push: (href: string | { pathname: string }) =>
      nav.calls.push(`push ${typeof href === 'string' ? href : href.pathname}`),
  },
  useNavigation: () => ({
    isFocused: () => nav.focused,
    getState: () => nav.stack,
    dispatch: (action: { type: string; source?: string; target?: string }) =>
      nav.calls.push(`${action.type} ${action.source} from ${action.target}`),
  }),
  useNavigationContainerRef: () => ({}),
  useSegments: () => nav.segments,
}));
vi.mock('@/hooks/use-catalog-detail', () => ({ prefetchCatalogDetail: vi.fn() }));

import {
  navigationTransitionListeners as transition,
  pushWhenSettled,
  useGoBack,
  useGoToTab,
} from '@/hooks/use-app-navigation';
import { useOpenItemDetail } from '@/utils/nav';

/** Render `hook` once and hand back what it returned. */
function run<T>(hook: () => T): T {
  let value!: T;
  function Probe() {
    value = hook();
    return null;
  }
  act(() => {
    create(<Probe />);
  });
  return value;
}

beforeEach(() => {
  // Each test starts well past the previous one's transition lock.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 60_000);
  nav.calls = [];
  nav.stack = { type: 'stack', key: 'profile-stack', index: 1, routes: [{ key: 'profile-1' }, { key: 'settings-1' }] };
  nav.focused = true;
  nav.canGoBack = true;
  nav.segments = [];
});

describe('useGoBack', () => {
  test('a pushed screen pops itself off its own stack, never an untargeted back', () => {
    run(() => useGoBack('/profile'))();
    expect(nav.calls).toEqual(['POP settings-1 from profile-stack']);
  });

  test('a double tap on Back goes back once', () => {
    const goBack = run(() => useGoBack('/profile'));
    goBack();
    goBack();
    expect(nav.calls).toEqual(['POP settings-1 from profile-stack']);
  });

  test('a stack root still goes back through the router', () => {
    nav.stack = { ...nav.stack, index: 0, routes: [{ key: 'profile-1' }] };
    run(() => useGoBack('/profile'))();
    expect(nav.calls).toEqual(['back']);
  });

  test('a tap on a screen that is already leaving does nothing', () => {
    nav.focused = false;
    run(() => useGoBack('/profile'))();
    expect(nav.calls).toEqual([]);
  });

  test('with nothing to go back to it opens the fallback', () => {
    nav.stack = { ...nav.stack, index: 0, routes: [{ key: 'profile-1' }] };
    nav.canGoBack = false;
    run(() => useGoBack('/profile'))();
    expect(nav.calls).toEqual(['replace /profile']);
  });
});

describe('useGoToTab', () => {
  test('inside the tabs it switches tab', () => {
    nav.segments = ['(tabs)', '(explore)', 'item-detail'];
    run(() => useGoToTab())('/cart');
    expect(nav.calls).toEqual(['navigate /cart']);
  });

  test('from a root-stack screen it pops back to the tabs instead of stacking new ones', () => {
    nav.segments = ['track-order'];
    run(() => useGoToTab())('/explore');
    expect(nav.calls).toEqual(['dismissTo /explore']);
  });
});

describe('pushWhenSettled', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(Date.now() + 60_000);
  });

  test('a settled stack pushes at once', () => {
    pushWhenSettled('/settings-security');
    expect(nav.calls).toEqual(['push /settings-security']);
  });

  test('a double tap pushes once', () => {
    pushWhenSettled('/settings-security');
    pushWhenSettled('/settings-security');
    transition.transitionStart();
    vi.advanceTimersByTime(300);
    pushWhenSettled('/settings-security');
    transition.transitionEnd();
    vi.advanceTimersByTime(1000);
    expect(nav.calls).toEqual(['push /settings-security']);
  });

  test('a tap during the tail of a back animation is pushed once it settles, not dropped', () => {
    transition.transitionStart(); // back to Profile starts
    vi.advanceTimersByTime(400); // looks finished; transitionEnd not yet in
    pushWhenSettled('/order-history');
    expect(nav.calls).toEqual([]); // never mid-transition
    vi.advanceTimersByTime(115);
    transition.transitionEnd(); // closing screen
    transition.transitionEnd(); // appearing screen
    vi.advanceTimersByTime(40);
    expect(nav.calls).toEqual(['push /order-history']);
  });

  test('a held tap still runs when transitionEnd never arrives', () => {
    transition.transitionStart();
    vi.advanceTimersByTime(200);
    pushWhenSettled('/liked');
    vi.advanceTimersByTime(600);
    expect(nav.calls).toEqual(['push /liked']);
  });

  test('two taps during one back animation push only the last row', () => {
    transition.transitionStart();
    pushWhenSettled('/order-history');
    pushWhenSettled('/liked');
    transition.transitionEnd();
    vi.advanceTimersByTime(40);
    expect(nav.calls).toEqual(['push /liked']);
  });
});

describe('useOpenItemDetail', () => {
  test.each([
    [['(tabs)', '(explore)', 'category'], '/item-detail/[id]'],
    [['(tabs)', '(ai-chat)', 'chat-item', '[id]'], '/chat-item/[id]'],
    [['(tabs)', '(garage)', 'garage-parts'], '/garage-item/[id]'],
    [['liked'], '/item-detail/[id]'],
  ])('from %j opens %s', (segments, pathname) => {
    nav.segments = segments;
    run(() => useOpenItemDetail())('part-1');
    expect(nav.calls).toEqual([`push ${pathname}`]);
  });
});
