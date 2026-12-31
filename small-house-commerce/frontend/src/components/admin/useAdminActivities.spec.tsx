import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi } from "@/lib/admin-api";
import { useAdminActivities } from "./useAdminActivities";

const activitiesResponse = {
  unreadCount: 1,
  items: [
    {
      id: "a1",
      kind: "REVIEW_HELPFUL",
      productId: "p1",
      productName: "Chair",
      productSlug: "chair",
      summary: "Maria: Great",
      createdAt: "2026-12-31T01:00:00.000Z",
      href: "/admin/products/p1/reviews",
    },
  ],
};

describe("useAdminActivities", () => {
  const list = vi.spyOn(adminApi, "notificationActivities");
  const markRead = vi.spyOn(adminApi, "markNotificationsRead");

  beforeEach(() => {
    list.mockReset();
    markRead.mockReset();
  });

  it("fetches unread activities and exposes ready/empty states", async () => {
    list.mockResolvedValueOnce(activitiesResponse);
    const { result } = renderHook(() => useAdminActivities());

    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.response).toEqual(activitiesResponse);

    list.mockResolvedValueOnce({ unreadCount: 0, items: [] });
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.status).toBe("empty"));
  });

  it("marks all read and reloads the list", async () => {
    list.mockResolvedValueOnce(activitiesResponse);
    const { result } = renderHook(() => useAdminActivities());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    markRead.mockResolvedValueOnce({ marked: 1 });
    list.mockResolvedValueOnce({ unreadCount: 0, items: [] });

    await expect(result.current.markAllRead()).resolves.toBe(true);
    expect(markRead).toHaveBeenCalledWith({ all: true });
    await waitFor(() => expect(result.current.status).toBe("empty"));
  });

  it("reports a failed mark-read without clearing the list", async () => {
    list.mockResolvedValueOnce(activitiesResponse);
    const { result } = renderHook(() => useAdminActivities());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    markRead.mockRejectedValueOnce(new Error("offline"));
    await expect(result.current.markAllRead()).resolves.toBe(false);
    expect(result.current.status).toBe("ready");
    expect(result.current.response).toEqual(activitiesResponse);
  });

  it("maps malformed responses to error and retries on demand", async () => {
    list
      .mockResolvedValueOnce({ unreadCount: -1, items: [] })
      .mockResolvedValueOnce(activitiesResponse);
    const { result } = renderHook(() => useAdminActivities());

    await waitFor(() => expect(result.current.status).toBe("error"));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });
});
