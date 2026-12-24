import { useState } from "react";

/** Detect a change in inputs when local state must be adjusted before rendering children. */
export function useChangedInputs(inputs: readonly unknown[]): boolean {
  const [previous, setPrevious] = useState<readonly unknown[] | null>(null);
  if (previous && previous.length === inputs.length &&
      previous.every((value, index) => Object.is(value, inputs[index]))) {
    return false;
  }
  setPrevious(inputs);
  return true;
}
