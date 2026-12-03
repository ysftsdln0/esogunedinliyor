"use client";

import { useCallback, useEffect, useState } from "react";
import {
  loadStoryData,
  parsePreviewScenario,
  type StoryData,
} from "@/lib/story-data";
import { isStaleDeployError } from "@/lib/stale-deploy";

export type StoryDataState =
  | { status: "loading" }
  | { status: "error"; message: string; staleDeploy: boolean }
  | ({ status: "ready" } & StoryData);

/** Hikâye verisini yükler; hata durumunda `retry` ile tekrar dener. */
export function useStoryData() {
  const [state, setState] = useState<StoryDataState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const scenario = parsePreviewScenario(window.location.search);
    loadStoryData(scenario).then(
      (data) => {
        if (!cancelled) setState({ status: "ready", ...data });
      },
      (error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          message:
            error instanceof Error ? error.message : "Beklenmeyen bir hata oluştu.",
          staleDeploy: isStaleDeployError(error),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
