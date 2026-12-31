import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebouncedValue } from './useDebouncedValue';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  return renderHook(({ value }) => useDebouncedValue(value), { initialProps: { value: 'a' } });
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('useDebouncedValue', () => {
  it('updates only after the delay', () => {
    const { result, rerender } = setup();
    expect(result.current).toBe('a');
    rerender({ value: 'b' });
    advance(299);
    expect(result.current).toBe('a');
    advance(1);
    expect(result.current).toBe('b');
  });

  it('keeps only the last of several quick changes', () => {
    const { result, rerender } = setup();
    rerender({ value: 'b' });
    advance(200);
    rerender({ value: 'c' });
    advance(299);
    expect(result.current).toBe('a');
    advance(1);
    expect(result.current).toBe('c');
  });

  it('clears the timer on unmount', () => {
    const { rerender, unmount } = setup();
    rerender({ value: 'b' });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
