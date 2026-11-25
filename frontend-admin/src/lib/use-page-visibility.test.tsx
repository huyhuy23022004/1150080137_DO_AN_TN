import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePageVisibility } from './use-page-visibility';

function setVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value,
  });
}

describe('usePageVisibility', () => {
  it('tracks browser tab visibility changes', () => {
    setVisibility('hidden');
    const { result } = renderHook(() => usePageVisibility());

    expect(result.current).toBe(false);

    act(() => {
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current).toBe(true);
  });
});
