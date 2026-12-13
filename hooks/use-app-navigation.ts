import { router, useNavigation, useNavigationContainerRef, useSegments, type Href } from 'expo-router';
import { useCallback, useRef } from 'react';

/** Back taps closer together than this are one tap. The screen is still
 *  animating out after the first, and a second `back` would pop the screen
 *  underneath it — from a tab's root that jumps to Explore (tabs go back to
 *  their first route). */
const BACK_TAP_GUARD_MS = 600;

/** Longest a push/pop animation (or an edge swipe) can hold navigation still.
 *  Caps the lock so a missed `transitionEnd` never leaves taps dead. */
const TRANSITION_LOCK_MAX_MS = 700;
let transitionLockedUntil = 0;
/** True from our own push until its transition ends: a second tap then is a
 *  double tap on the same row, not a new intent. */
let pushInFlight = false;
/** A tap that landed while another screen was still animating (typically the
 *  tail of a back animation, which looks finished ~150-350ms before
 *  `transitionEnd`). It runs as soon as the stack settles instead of being
 *  dropped — dropping it is what made rows need a second tap. */
let pendingHref: Href | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
/** Both screens of a transition report `transitionEnd`; wait for the pair. */
const PENDING_SETTLE_MS = 32;

function schedulePending(delayMs: number): void {
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(flushPending, Math.max(0, delayMs));
}

function flushPending(): void {
  pendingTimer = null;
  if (!pendingHref) return;
  if (isNavigationTransitioning()) {
    schedulePending(transitionLockedUntil - Date.now() + PENDING_SETTLE_MS);
    return;
  }
  const href = pendingHref;
  pendingHref = null;
  startPush(href);
}

function startPush(href: Href): void {
  // Lock right away; `transitionStart` arrives a frame after the push.
  transitionLockedUntil = Date.now() + TRANSITION_LOCK_MAX_MS;
  pushInFlight = true;
  router.push(href);
}

function settle(): void {
  transitionLockedUntil = 0;
  pushInFlight = false;
  if (pendingHref) schedulePending(PENDING_SETTLE_MS);
}

/**
 * Native-stack `screenListeners` that mark when a screen is animating in or
 * out, swipe-back included. A push or pop that lands mid-transition on a real
 * iPhone leaves UIKit's stack frozen — the screen stays up, Back and the swipe
 * stop working, and the tab never returns to its root.
 */
export const navigationTransitionListeners = {
  transitionStart: () => {
    // A lock that already lapsed (missed `transitionEnd`) can't belong to our push.
    if (!isNavigationTransitioning()) pushInFlight = false;
    transitionLockedUntil = Date.now() + TRANSITION_LOCK_MAX_MS;
  },
  transitionEnd: settle,
  gestureCancel: settle,
};

export function isNavigationTransitioning(): boolean {
  return Date.now() < transitionLockedUntil;
}

/** `router.push` that never pushes mid-transition. A tap during our own push
 *  is a double tap and is ignored; a tap during any other transition (a back
 *  still settling) is held and pushed the moment the stack is still. */
export function pushWhenSettled(href: Href): void {
  if (!isNavigationTransitioning()) {
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = null;
    pendingHref = null;
    startPush(href);
    return;
  }
  if (pushInFlight) return;
  pendingHref = href;
  schedulePending(transitionLockedUntil - Date.now() + PENDING_SETTLE_MS);
}

/**
 * Back-button handler that acts once per screen. Ignores taps that land while
 * the screen is already leaving; falls back to `fallbackHref` when there is
 * nothing to go back to (cold start / deep link straight into the screen).
 *
 * A pushed screen pops ITSELF off its own stack. `router.back()` sends an
 * untargeted GO_BACK to whichever navigator holds focus at that moment; when
 * the Profile stack didn't take it (an iPhone tap on the arrow, which sits in
 * the edge-swipe zone, racing the native pop), it bubbled to the tabs —
 * Explore came up and Settings stayed on the Profile tab, to reappear on the
 * next visit. A POP targeted at this screen's stack never bubbles: it removes
 * this screen, or does nothing if it is already gone.
 */
export function useGoBack(fallbackHref?: string) {
  const navigation = useNavigation();
  const lastTapRef = useRef(0);

  return useCallback(() => {
    const now = Date.now();
    if (now - lastTapRef.current < BACK_TAP_GUARD_MS) return;
    if (isNavigationTransitioning()) return;
    lastTapRef.current = now;
    if (!navigation.isFocused()) return;
    // Focused, so this screen is the top of its own stack.
    const stack = navigation.getState?.();
    if (stack?.type === 'stack' && stack.index > 0) {
      transitionLockedUntil = now + TRANSITION_LOCK_MAX_MS;
      const source = stack.routes[stack.index].key;
      navigation.dispatch({ type: 'POP', payload: { count: 1 }, source, target: stack.key });
      return;
    }
    if (router.canGoBack()) {
      transitionLockedUntil = now + TRANSITION_LOCK_MAX_MS;
      router.back();
      return;
    }
    if (fallbackHref) router.replace(fallbackHref as Href);
  }, [navigation, fallbackHref]);
}

/**
 * Switch to a tab's root screen from anywhere. Inside the tabs a plain
 * `navigate` switches tab. From a ROOT-stack screen (order history, track
 * order, offers…) `navigate` would push a whole second tab navigator on top,
 * so it pops back to the existing one instead.
 */
export function useGoToTab() {
  const inTabs = useSegments()[0] === '(tabs)';
  return useCallback(
    (href: '/explore' | '/garage' | '/cart' | '/profile') => {
      if (inTabs) router.navigate(href);
      else router.dismissTo(href);
    },
    [inTabs],
  );
}

/**
 * Start navigation over on Explore with fresh tab stacks — after the account
 * changes (sign out, account deletion), nothing from the previous session
 * should stay on a tab. `__root` is Expo Router's slot above app/_layout; its
 * `(tabs)` opens on Explore.
 */
export function useResetToExplore() {
  const rootNavigation = useNavigationContainerRef();
  return useCallback(() => {
    if (rootNavigation.getRootState()?.routeNames?.includes('__root')) {
      rootNavigation.reset({ index: 0, routes: [{ name: '__root', state: { index: 0, routes: [{ name: '(tabs)' }] } }] });
    } else {
      router.replace('/explore');
    }
  }, [rootNavigation]);
}
