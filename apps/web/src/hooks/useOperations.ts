import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, OperationsSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/unstable/reactivity";
import * as Option from "effect/Option";
import { useMemo } from "react";

import { operationsEnvironment } from "../state/operations";

/** Live Operations snapshot for one environment, or null while disconnected/loading. */
export function useOperationsSnapshot(
  environmentId: EnvironmentId | null,
): OperationsSnapshot | null {
  const atom = useMemo(
    () =>
      Atom.make((get): OperationsSnapshot | null => {
        if (environmentId === null) return null;
        const result = get(operationsEnvironment.snapshot({ environmentId, input: {} }));
        return Option.getOrNull(AsyncResult.value(result));
      }),
    [environmentId],
  );
  return useAtomValue(atom);
}
