import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { zh } from "@/i18n/zh";
import { verificationItemTitle, verificationTemplateName } from "./verification-i18n";

const tEn = (key: keyof typeof en) => en[key];
const tZh = (key: keyof typeof zh) => zh[key];

describe("verification copy in the admin language", () => {
  it("shows the English title for a shipped question", () => {
    expect(verificationItemTitle(tEn, "phone_valid", "确认联系电话是否有效")).toBe(
      "Confirm the phone number is reachable",
    );
  });

  it("keeps the Chinese title in Chinese", () => {
    expect(verificationItemTitle(tZh, "phone_valid", "ignore")).toBe("确认联系电话是否有效");
  });

  it("falls back to the stored title for a custom question", () => {
    expect(verificationItemTitle(tEn, "custom:123", "Ask about the stairs")).toBe(
      "Ask about the stairs",
    );
  });

  it("translates the shipped template names", () => {
    expect(verificationTemplateName(tEn, "cod_basic", "普通COD审核")).toBe("Standard COD review");
    expect(verificationTemplateName(tEn, "custom-t", "我的模板")).toBe("我的模板");
  });
});
