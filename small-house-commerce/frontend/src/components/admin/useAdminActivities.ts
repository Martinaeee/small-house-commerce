"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import {
  parseAdminActivitiesResponse,
  parseMarkReadResponse,
  type AdminActivitiesResponse,
} from "@/lib/admin-notifications";

export type AdminActivitiesStatus = "loading" | "ready" | "empty" | "error";

interface AdminActivitiesState {
  status: AdminActivitiesStatus;
  response: AdminActivitiesResponse | null;
}

export interface UseAdminActivitiesResult extends AdminActivitiesState {
  retry(): void;
  refresh(): void;
  markAllRead(): Promise<boolean>;
}

const LOADING_STATE: AdminActivitiesState = {
  status: "loading",
  response: null,
};

/** Unread storefront interactions shown on the notifications page. */
export function useAdminActivities(): UseAdminActivitiesResult {
  const requestId = useRef(0);
  const [requestKey, setRequestKey] = useState(0);
  const [state, setState] = useState<AdminActivitiesState>(LOADING_STATE);

  useEffect(() => {
    const id = ++requestId.current;
    const controller = new AbortController();

    void adminApi
      .notificationActivities(controller.signal)
      .then(parseAdminActivitiesResponse)
      .then((response) => {
        if (id !== requestId.current || controller.signal.aborted) return;
        setState({
          status: response.items.length === 0 ? "empty" : "ready",
          response,
        });
      })
      .catch((error: unknown) => {
        if (
          id !== requestId.current ||
          controller.signal.aborted ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return;
        }
        setState({ status: "error", response: null });
      });

    return () => {
      controller.abort();
    };
  }, [requestKey]);

  const refresh = useCallback(() => {
    requestId.current += 1;
    setState(LOADING_STATE);
    setRequestKey((current) => current + 1);
  }, []);

  const markAllRead = useCallback(async () => {
    try {
      parseMarkReadResponse(await adminApi.markNotificationsRead({ all: true }));
      requestId.current += 1;
      setState(LOADING_STATE);
      setRequestKey((current) => current + 1);
      return true;
    } catch {
      return false;
    }
  }, []);

  return { ...state, retry: refresh, refresh, markAllRead };
}
