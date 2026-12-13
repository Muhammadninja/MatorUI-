import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, test, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { host } = vi.hoisted(() => ({
  host:
    (type: string) =>
    ({ children, ...p }: Record<string, unknown> & { children?: React.ReactNode }) =>
      React.createElement(type, p, children),
}));

vi.mock('react-native', () => ({
  I18nManager: { isRTL: false },
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios ?? o.default },
  Switch: host('switch'),
}));
vi.mock('expo-image', () => ({}));
vi.mock('@/components/shared/app-badge', () => ({ AppBadge: host('badge') }));
vi.mock('@/components/shared/app-icon', () => ({ AppIcon: host('icon') }));
vi.mock('@/components/shared/app-image', () => ({ default: host('image') }));
vi.mock('@/components/shared/app-text', () => ({ AppText: host('text') }));
vi.mock('@/components/shared/app-view', () => ({
  AppPressableView: host('pressable'),
  AppView: host('view'),
}));
vi.mock('@/components/shared/app-view/colors', () => ({ useColorToken: () => undefined }));
vi.mock('@/contexts/theme.context', () => ({
  useThemeContext: () => ({ tokens: {}, scheme: 'light' }),
}));
vi.mock('@/themes', () => ({}));
vi.mock('@/utils/haptics', () => ({ triggerHaptic: vi.fn() }));

import { AppListItem } from './app-list-item';

function pressableProps(element: React.ReactElement) {
  let r!: ReactTestRenderer;
  act(() => {
    r = create(element);
  });
  return r.root.find((n) => (n.type as unknown) === 'pressable').props as Record<string, unknown>;
}

describe('AppListItem press wiring', () => {
  // A Pressable with ANY onLongPress turns a tap held past ~500ms into a long
  // press and drops onPress — so a plain nav row must not register one.
  test('a row without onLongPress does not register a long-press handler', () => {
    const props = pressableProps(<AppListItem title="Orders" onPress={() => {}} />);
    expect(props.onLongPress).toBeUndefined();
    expect(typeof props.onPress).toBe('function');
  });

  test('onPress fires the caller handler', () => {
    const onPress = vi.fn();
    const props = pressableProps(<AppListItem title="Orders" onPress={onPress} />);
    (props.onPress as () => void)();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('an explicit onLongPress is still wired', () => {
    const onLongPress = vi.fn();
    const props = pressableProps(
      <AppListItem title="Orders" onPress={() => {}} onLongPress={onLongPress} />,
    );
    (props.onLongPress as () => void)();
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  // The wrapper's padding sits outside the Pressable, so without a slop that
  // matches it every edge of the visible row was a dead band.
  test('the touch area reaches the edges of the padded row', () => {
    const props = pressableProps(<AppListItem title="Orders" size="md" onPress={() => {}} />);
    expect(props.hitSlop).toEqual({ top: props.py, bottom: props.py, left: props.px, right: props.px });
  });

  test('the touch area follows a py override', () => {
    const props = pressableProps(<AppListItem title="Orders" py={10} onPress={() => {}} />);
    expect(props.hitSlop).toMatchObject({ top: 10, bottom: 10 });
  });

  test('an explicit hitSlop wins', () => {
    const props = pressableProps(<AppListItem title="Orders" hitSlop={4} onPress={() => {}} />);
    expect(props.hitSlop).toBe(4);
  });

  test('disabled rows ignore presses', () => {
    const onPress = vi.fn();
    const props = pressableProps(<AppListItem title="Orders" disabled onPress={onPress} />);
    (props.onPress as () => void)();
    expect(onPress).not.toHaveBeenCalled();
  });
});
