import 'vitest';

declare module 'vitest' {
  interface Assertion<R = unknown> {
    toHaveNoViolations(): Promise<R>;
  }
  interface AsymmetricMatchersContaining {
    toHaveNoViolations(): void;
  }
}
