"use client";

import { useCallback, useState } from "react";
import { Dialog } from "@/components/admin/Dialog";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { Button } from "@/components/ui/Button";
import { adminApi, type SalesStage } from "@/lib/admin-api";
import {
  canSelectOnSale,
  SKU_STAGE_LABELS,
} from "@/lib/sku-stage";

const INTEGER_RE = /^[+-]?\d+$/;
const MAX_QTY = 1_000_000;

export interface SkuStageDialogTarget {
  skuId: string;
  skuCode: string;
  salesStage: SalesStage;
  trialOrderLimit: number | null;
  expectedArrivalDate: string | null;
  qianyiSkuCode: string | null;
}

export interface SkuStageDialogSaved {
  salesStage: SalesStage;
  trialOrderLimit: number | null;
  expectedArrivalDate: string | null;
}

/**
 * Sales-stage editor shared by the product form (legacy inventory block and
 * the typed variant matrix). It writes through the same admin stage endpoint
 * as the inventory page, so both pages stay in sync.
 */
export function SkuStageDialog({
  target,
  onClose,
  onSaved,
}: {
  target: SkuStageDialogTarget | null;
  onClose: () => void;
  onSaved: (skuId: string, saved: SkuStageDialogSaved) => void;
}) {
  const targetKey = target?.skuId ?? null;
  const [syncedKey, setSyncedKey] = useState<string | null>(null);
  const [stageInput, setStageInput] = useState<SalesStage>("TRIAL");
  const [trialLimitInput, setTrialLimitInput] = useState("");
  const [etaInput, setEtaInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (targetKey !== syncedKey) {
    setSyncedKey(targetKey);
    if (target) {
      setStageInput(target.salesStage);
      setTrialLimitInput(
        target.trialOrderLimit !== null ? String(target.trialOrderLimit) : "",
      );
      setEtaInput(target.expectedArrivalDate ?? "");
    }
    setPending(false);
    setError(null);
    setNotice(null);
  }

  const close = useCallback(() => {
    if (pending) return;
    onClose();
  }, [pending, onClose]);

  const submit = useCallback(
    async () => {
      if (!target || pending) return;
      setError(null);
      const rawLimit = trialLimitInput.trim();
      let trialOrderLimit: number | null = null;
      if (rawLimit !== "") {
        if (!INTEGER_RE.test(rawLimit)) {
          setError("接单额度必须是整数。");
          return;
        }
        trialOrderLimit = Number(rawLimit);
        if (trialOrderLimit < 0 || trialOrderLimit > MAX_QTY) {
          setError("接单额度必须在 0 到 1,000,000 之间。");
          return;
        }
      }
      if (stageInput === "TRIAL" && trialOrderLimit === null) {
        setError("测品阶段必须填写接单额度。");
        return;
      }
      if (
        stageInput === "ON_SALE" &&
        target.salesStage !== "ON_SALE" &&
        !target.qianyiSkuCode?.trim()
      ) {
        setError("请先绑定千易 SKU 后再调整为正式销售阶段。");
        return;
      }
      setPending(true);
      try {
        const result = await adminApi.updateSkuStage(target.skuId, {
          salesStage: stageInput,
          trialOrderLimit,
          expectedArrivalDate: etaInput || null,
        });
        onSaved(target.skuId, {
          salesStage: result.salesStage,
          trialOrderLimit: result.trialOrderLimit,
          expectedArrivalDate: result.expectedArrivalDate,
        });
        setNotice("销售阶段已更新");
      } catch (err) {
        setError(err instanceof Error ? err.message : "更新失败");
      } finally {
        setPending(false);
      }
    },
    [
      target,
      pending,
      trialLimitInput,
      stageInput,
      etaInput,
      onSaved,
    ],
  );

  return (
    <Dialog
      open={target !== null}
      onClose={close}
      title="设置销售阶段"
      width="md"
    >
      {target ? (
        notice ? (
          <div>
            <p className="text-sm text-ink-secondary">
              SKU <span className="font-semibold">{target.skuCode}</span>
            </p>
            <p
              role="status"
              className="mt-3 rounded-lg bg-emerald-100 px-3 py-2 text-sm text-emerald-800"
            >
              {notice}
            </p>
            <div className="mt-6 flex justify-end">
              <Button type="button" variant="primary" size="md" onClick={close}>
                完成
              </Button>
            </div>
          </div>
        ) : (
          <div
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                // The dialog can live inside the product form: Enter saves the
                // stage instead of submitting the surrounding product form.
                event.preventDefault();
                event.stopPropagation();
                void submit();
              }
            }}
          >
            <div className="flex flex-col gap-4">
              <Field label="SKU" htmlFor="product-stage-sku">
                <TextInput
                  id="product-stage-sku"
                  value={target.skuCode}
                  readOnly
                />
              </Field>
              <Field
                label="销售阶段"
                htmlFor="product-stage-select"
                hint="测品：按接单额度销售，不绑定真实库存；采购备货/缺货补货：登记计划后自动切换；正式销售：按真实库存销售，需先绑定千易 SKU。"
              >
                <Select
                  id="product-stage-select"
                  value={stageInput}
                  disabled={pending}
                  onChange={(e) => setStageInput(e.target.value as SalesStage)}
                >
                  {(Object.keys(SKU_STAGE_LABELS) as SalesStage[]).map(
                    (stage) => {
                      const needsBinding =
                        stage === "ON_SALE" &&
                        !canSelectOnSale(target);
                      return (
                        <option
                          key={stage}
                          value={stage}
                          disabled={needsBinding}
                        >
                          {SKU_STAGE_LABELS[stage]}
                          {needsBinding ? "（需先绑定千易 SKU）" : ""}
                        </option>
                      );
                    },
                  )}
                </Select>
              </Field>
              {target.salesStage !== "ON_SALE" && !target.qianyiSkuCode?.trim() ? (
                <p
                  data-testid="product-stage-qianyi-hint"
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                >
                  该 SKU 还没有绑定千易 SKU，暂时不能切换到「正式销售」。请先到{" "}
                  <a
                    href="/admin/settings/qianyi"
                    className="font-semibold underline"
                  >
                    千易设置
                  </a>{" "}
                  绑定千易 SKU。
                </p>
              ) : null}
              <Field
                label="测品接单额度"
                htmlFor="product-stage-trial-limit"
                hint="仅测品阶段使用：最多可接受多少件订单（含已占用的待履约订单）。"
              >
                <TextInput
                  id="product-stage-trial-limit"
                  inputMode="numeric"
                  placeholder="例如 100"
                  value={trialLimitInput}
                  disabled={pending}
                  onChange={(e) => setTrialLimitInput(e.target.value)}
                />
              </Field>
              <Field
                label="预计到货日期（可选）"
                htmlFor="product-stage-eta"
                hint="测品阶段前台预计交付时间使用；采购/补货阶段优先取计划里的预计到货日。"
              >
                <TextInput
                  id="product-stage-eta"
                  type="date"
                  value={etaInput}
                  disabled={pending}
                  onChange={(e) => setEtaInput(e.target.value)}
                />
              </Field>
            </div>
            {error ? (
              <p
                role="alert"
                className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800"
              >
                {error}
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={close}
                disabled={pending}
              >
                返回
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => void submit()}
                disabled={pending}
              >
                {pending ? "保存中…" : "保存阶段"}
              </Button>
            </div>
          </div>
        )
      ) : null}
    </Dialog>
  );
}
