import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ImageUrlInput } from "@/components/admin/ImageUrlInput";

const uploadImageMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/admin-api", () => ({
  adminApi: { uploadImage: uploadImageMock },
}));

function heroFile(): File {
  return new File(["x"], "hero.png", { type: "image/png" });
}

function pickFile(container: HTMLElement): void {
  const input = container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("file input missing");
  fireEvent.change(input, { target: { files: [heroFile()] } });
}

describe("ImageUrlInput low-resolution warning", () => {
  it("warns when the uploaded master is narrower than the slot needs", async () => {
    uploadImageMock.mockResolvedValue({ url: "/uploads/hero.png", width: 1672 });
    const { container } = render(
      <ImageUrlInput
        ariaLabel="Hero image URL"
        value=""
        onChange={() => undefined}
        minWidth={2000}
      />,
    );

    pickFile(container);

    expect(await screen.findByRole("status")).toHaveTextContent("1672px");
    expect(screen.getByRole("status")).toHaveTextContent("2000px");
  });

  it("stays silent when the master is large enough", async () => {
    uploadImageMock.mockResolvedValue({ url: "/uploads/hero.png", width: 2560 });
    const { container } = render(
      <ImageUrlInput
        ariaLabel="Hero image URL"
        value=""
        onChange={() => undefined}
        minWidth={2000}
      />,
    );

    pickFile(container);

    await waitFor(() => expect(uploadImageMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
