"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Dialog } from "@/components/admin/Dialog";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/ui/Button";
import { useAdminI18n } from "@/lib/admin-i18n";
import {
  adminApi,
  type AdminJtAddressMapping,
  type AdminJtAddressMappingInput,
  type AdminJtCargoHealth,
  type AdminJtWarehouseProfile,
  type AdminJtWarehouseProfileInput,
} from "@/lib/admin-api";

const EMPTY_COST_HEALTH: AdminJtCargoHealth["cost"] = {
  enabled: false,
  pausedUntil: null,
  lastSuccessAt: null,
  lastError: null,
  counts: { pending: 0, unconfigured: 0, unmapped: 0, unavailable: 0 },
};

function profileInput(profile: AdminJtWarehouseProfile): AdminJtWarehouseProfileInput {
  return {
    status: profile.status,
    currency: profile.currency,
    paymentType: profile.paymentType ?? undefined,
    expressType: profile.expressType ?? undefined,
    deliveryType: profile.deliveryType ?? undefined,
    goodsType: profile.goodsType ?? undefined,
    sendProvince: profile.sendProvince ?? undefined,
    sendCity: profile.sendCity ?? undefined,
    sendArea: profile.sendArea ?? undefined,
    senderName: profile.senderName ?? undefined,
    senderPhone: profile.senderPhone ?? undefined,
    senderAddress: profile.senderAddress ?? undefined,
    senderPostalCode: profile.senderPostalCode ?? undefined,
  };
}

function mappingInput(mapping?: AdminJtAddressMapping): AdminJtAddressMappingInput {
  return {
    psgcProvince: mapping?.psgcProvince ?? "",
    psgcCity: mapping?.psgcCity ?? "",
    psgcBarangay: mapping?.psgcBarangay ?? "",
    jtProvince: mapping?.jtProvince ?? "",
    jtCity: mapping?.jtCity ?? "",
    jtArea: mapping?.jtArea ?? "",
    status: mapping?.status ?? "MANUAL_VERIFIED",
  };
}

/**
 * J&T trace health and cost-maintenance controls. Credentials stay server-side;
 * every write is built from the explicit non-secret DTO fields below.
 */
export default function JtCargoSettingsPage() {
  const { t } = useAdminI18n();
  const [health, setHealth] = useState<AdminJtCargoHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [profiles, setProfiles] = useState<AdminJtWarehouseProfile[]>([]);
  const [mappings, setMappings] = useState<AdminJtAddressMapping[]>([]);
  const [maintenanceLoading, setMaintenanceLoading] = useState(true);
  const [maintenanceError, setMaintenanceError] = useState(false);
  const healthRequest = useRef(0);
  const maintenanceRequest = useRef(0);

  const [editingProfile, setEditingProfile] = useState<AdminJtWarehouseProfile | null>(null);
  const [profileDraft, setProfileDraft] = useState<AdminJtWarehouseProfileInput | null>(null);
  const [editingMapping, setEditingMapping] = useState<AdminJtAddressMapping | null | undefined>(undefined);
  const [mappingDraft, setMappingDraft] = useState<AdminJtAddressMappingInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const loadHealth = useCallback(() => {
    const id = ++healthRequest.current;
    return adminApi
      .getJtCargoHealth()
      .then((next) => {
        if (id === healthRequest.current) {
          setHealth(next);
          setError(false);
          setLoading(false);
        }
      })
      .catch(() => {
        if (id === healthRequest.current) {
          setError(true);
          setLoading(false);
        }
      });
  }, []);

  const loadMaintenance = useCallback(() => {
    const id = ++maintenanceRequest.current;
    return Promise.all([
      adminApi.getJtWarehouseProfiles(),
      adminApi.getJtAddressMappings(),
    ])
      .then(([nextProfiles, nextMappings]) => {
        if (id === maintenanceRequest.current) {
          setProfiles(nextProfiles);
          setMappings(nextMappings);
          setMaintenanceError(false);
          setMaintenanceLoading(false);
        }
      })
      .catch(() => {
        if (id === maintenanceRequest.current) {
          setMaintenanceError(true);
          setMaintenanceLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    const healthRequests = healthRequest;
    const maintenanceRequests = maintenanceRequest;
    void loadHealth();
    void loadMaintenance();
    return () => {
      healthRequests.current++;
      maintenanceRequests.current++;
    };
  }, [loadHealth, loadMaintenance]);

  const refresh = () => {
    setLoading(true);
    setError(false);
    setMaintenanceLoading(true);
    setMaintenanceError(false);
    void loadHealth();
    void loadMaintenance();
  };

  const openProfile = (profile: AdminJtWarehouseProfile) => {
    setEditingProfile(profile);
    setProfileDraft(profileInput(profile));
    setSaveError(null);
    setSaveNotice(null);
  };

  const closeProfile = () => {
    if (saving) return;
    setEditingProfile(null);
    setProfileDraft(null);
    setSaveError(null);
  };

  async function refreshProfilesAfterSave(): Promise<void> {
    try {
      setProfiles(await adminApi.getJtWarehouseProfiles());
    } catch {
      setSaveNotice(t("jt_cost_saved_refresh_failed"));
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!editingProfile || !profileDraft) return;
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      await adminApi.updateJtWarehouseProfile(editingProfile.warehouseId, {
        status: profileDraft.status,
        currency: profileDraft.currency,
        paymentType: profileDraft.paymentType,
        expressType: profileDraft.expressType,
        deliveryType: profileDraft.deliveryType,
        goodsType: profileDraft.goodsType,
        sendProvince: profileDraft.sendProvince,
        sendCity: profileDraft.sendCity,
        sendArea: profileDraft.sendArea,
        senderName: profileDraft.senderName,
        senderPhone: profileDraft.senderPhone,
        senderAddress: profileDraft.senderAddress,
        senderPostalCode: profileDraft.senderPostalCode,
      });
      setEditingProfile(null);
      setProfileDraft(null);
      setSaveNotice(t("jt_cost_saved"));
      await refreshProfilesAfterSave();
    } catch {
      setSaveError(t("jt_cost_save_failed"));
    } finally {
      setSaving(false);
    }
  }

  const openMapping = (mapping?: AdminJtAddressMapping) => {
    setEditingMapping(mapping ?? null);
    setMappingDraft(mappingInput(mapping));
    setSaveError(null);
    setSaveNotice(null);
  };

  const closeMapping = () => {
    if (saving) return;
    setEditingMapping(undefined);
    setMappingDraft(null);
    setSaveError(null);
  };

  async function refreshMappingsAfterSave(): Promise<void> {
    try {
      setMappings(await adminApi.getJtAddressMappings());
    } catch {
      setSaveNotice(t("jt_cost_saved_refresh_failed"));
    }
  }

  async function saveMapping(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!mappingDraft || editingMapping === undefined) return;
    if (mappingDraft.psgcBarangay.trim() && !mappingDraft.jtArea.trim()) {
      setSaveError(t("jt_cost_area_required"));
      return;
    }
    const body: AdminJtAddressMappingInput = {
      psgcProvince: mappingDraft.psgcProvince.trim(),
      psgcCity: mappingDraft.psgcCity.trim(),
      psgcBarangay: mappingDraft.psgcBarangay.trim(),
      jtProvince: mappingDraft.jtProvince.trim(),
      jtCity: mappingDraft.jtCity.trim(),
      jtArea: mappingDraft.jtArea.trim(),
      status: mappingDraft.status,
    };
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      await adminApi.saveJtAddressMapping(body, editingMapping?.id);
      setEditingMapping(undefined);
      setMappingDraft(null);
      setSaveNotice(t("jt_cost_saved"));
      await refreshMappingsAfterSave();
    } catch {
      setSaveError(t("jt_cost_save_failed"));
    } finally {
      setSaving(false);
    }
  }

  const due = health?.counts?.due ?? 0;
  const unknownScans = health?.counts?.unknownScans ?? 0;
  const cost = health?.cost ?? EMPTY_COST_HEALTH;

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title={t("jt_cargo_title")} subtitle={t("jt_cargo_description")} />
        <Button
          size="sm"
          variant="secondary"
          disabled={loading || maintenanceLoading}
          onClick={refresh}
        >
          {t("jt_cargo_refresh")}
        </Button>
      </div>

      <section className="rounded-lg border border-border bg-surface p-4 text-sm">
        {loading ? (
          <p role="status" className="text-muted">{t("jt_cargo_loading")}</p>
        ) : error ? (
          <p role="alert" className="text-red-700">{t("jt_cargo_load_failed")}</p>
        ) : health ? (
          <div className="space-y-3">
            <span
              className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${
                health.enabled ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"
              }`}
            >
              {t(health.enabled ? "jt_cargo_enabled" : "jt_cargo_settings_off")}
            </span>
            <dl className="grid gap-2 sm:grid-cols-2">
              <div>{`${t("jt_cargo_last_success")}: ${health.lastSuccessAt ?? t("jt_cargo_never")}`}</div>
              <div>{`${t("jt_cargo_last_error")}: ${health.lastError ?? t("jt_cargo_none")}`}</div>
              <div>{`${t("jt_cargo_due")}: ${due}`}</div>
              <div>{`${t("jt_cargo_unknown_scans")}: ${unknownScans}`}</div>
              <div className="sm:col-span-2">
                {`${t("jt_cargo_paused_until")}: ${health.pausedUntil ?? t("jt_cargo_not_paused")}`}
              </div>
            </dl>
          </div>
        ) : null}
      </section>

      {health ? (
        <section
          role="region"
          aria-label={t("jt_cost_health")}
          className="rounded-lg border border-border bg-surface p-4 text-sm"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-ink">{t("jt_cost_health")}</h2>
            <span className="rounded-full bg-background px-2.5 py-1 text-xs font-medium text-ink-secondary">
              {t(cost.enabled ? "jt_cost_enabled" : "jt_cost_disabled")}
            </span>
          </div>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div>{`${t("jt_cost_last_success")}: ${cost.lastSuccessAt ?? t("jt_cargo_never")}`}</div>
            <div>{`${t("jt_cost_last_error")}: ${cost.lastError ?? t("jt_cargo_none")}`}</div>
            <div>{`${t("jt_cost_pending")}: ${cost.counts.pending}`}</div>
            <div>{`${t("jt_cost_unconfigured")}: ${cost.counts.unconfigured}`}</div>
            <div>{`${t("jt_cost_unmapped")}: ${cost.counts.unmapped}`}</div>
            <div>{`${t("jt_cost_unavailable")}: ${cost.counts.unavailable}`}</div>
            <div className="sm:col-span-2">
              {`${t("jt_cost_paused_until")}: ${cost.pausedUntil ?? t("jt_cargo_not_paused")}`}
            </div>
          </dl>
        </section>
      ) : null}

      {saveNotice ? (
        <p role="status" className="text-xs font-medium text-ink-secondary">
          {saveNotice}
        </p>
      ) : null}

      <section className="rounded-lg border border-border bg-card p-4 text-sm">
        {maintenanceLoading ? (
          <p role="status" className="text-ink-muted">{t("jt_cost_loading")}</p>
        ) : maintenanceError ? (
          <p role="alert" className="text-promo">{t("jt_cost_maintenance_failed")}</p>
        ) : (
          <div className="space-y-5">
            <div>
              <h2 className="font-semibold text-ink">{t("jt_cost_profiles_title")}</h2>
              {profiles.length === 0 ? (
                <p className="mt-2 text-xs text-ink-muted">{t("jt_cost_profiles_empty")}</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-ink-muted">
                        <th className="px-2 py-2">{t("jt_cost_profiles_title")}</th>
                        <th className="px-2 py-2">{t("jt_cost_profile_status")}</th>
                        <th className="px-2 py-2">{t("jt_cost_currency")}</th>
                        <th className="px-2 py-2">{t("jt_cost_express_type")}</th>
                        <th className="px-2 py-2">{t("jt_cost_send_city")}</th>
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {profiles.map((profile) => (
                        <tr key={profile.warehouseId} className="border-b border-border last:border-0">
                          <td className="px-2 py-2 font-medium text-ink">{profile.warehouseName}</td>
                          <td className="px-2 py-2">{profile.status}</td>
                          <td className="px-2 py-2">{profile.currency}</td>
                          <td className="px-2 py-2">{profile.expressType}</td>
                          <td className="px-2 py-2">{[profile.sendProvince, profile.sendCity, profile.sendArea].filter(Boolean).join(" · ")}</td>
                          <td className="px-2 py-2 text-right">
                            <button
                              type="button"
                              aria-label={`${t("jt_cost_edit")} ${profile.warehouseName}`}
                              onClick={() => openProfile(profile)}
                              className="font-semibold text-cta hover:underline"
                            >
                              {t("jt_cost_edit")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-ink">{t("jt_cost_mappings_title")}</h2>
                <Button size="sm" variant="secondary" onClick={() => openMapping()}>
                  {t("jt_cost_mapping_add")}
                </Button>
              </div>
              {mappings.length === 0 ? (
                <p className="mt-2 text-xs text-ink-muted">{t("jt_cost_mappings_empty")}</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[860px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-ink-muted">
                        <th className="px-2 py-2">PSGC</th>
                        <th className="px-2 py-2">J&amp;T</th>
                        <th className="px-2 py-2">{t("jt_cost_mapping_status")}</th>
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {mappings.map((mapping) => {
                        const psgc = [mapping.psgcProvince, mapping.psgcCity, mapping.psgcBarangay].filter(Boolean).join(" · ");
                        return (
                          <tr key={mapping.id} className="border-b border-border last:border-0">
                            <td className="px-2 py-2 text-ink">{psgc}</td>
                            <td className="px-2 py-2">{[mapping.jtProvince, mapping.jtCity, mapping.jtArea].filter(Boolean).join(" · ")}</td>
                            <td className="px-2 py-2">{mapping.status}</td>
                            <td className="px-2 py-2 text-right">
                              <button
                                type="button"
                                aria-label={`${t("jt_cost_edit")} ${psgc}`}
                                onClick={() => openMapping(mapping)}
                                className="font-semibold text-cta hover:underline"
                              >
                                {t("jt_cost_edit")}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      <p className="max-w-3xl text-xs leading-relaxed text-muted">
        {t("jt_cargo_server_credentials")}
      </p>

      <Dialog open={editingProfile !== null} onClose={closeProfile} title={t("jt_cost_profile_edit")}>
        {profileDraft ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveProfile(event)}>
            <Field label={t("jt_cost_profile_status")}>
              <Select
                aria-label={t("jt_cost_profile_status")}
                value={profileDraft.status}
                onChange={(event) => setProfileDraft({ ...profileDraft, status: event.target.value as AdminJtWarehouseProfileInput["status"] })}
              >
                <option value="UNCONFIGURED">UNCONFIGURED</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="DISABLED">DISABLED</option>
              </Select>
            </Field>
            <Field label={t("jt_cost_currency")}>
              <TextInput aria-label={t("jt_cost_currency")} value={profileDraft.currency ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, currency: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_payment_type")}>
              <TextInput aria-label={t("jt_cost_payment_type")} type="number" value={profileDraft.paymentType ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, paymentType: event.target.value === "" ? undefined : Number(event.target.value) })} />
            </Field>
            <Field label={t("jt_cost_express_type")}>
              <TextInput aria-label={t("jt_cost_express_type")} value={profileDraft.expressType ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, expressType: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_delivery_type")}>
              <TextInput aria-label={t("jt_cost_delivery_type")} value={profileDraft.deliveryType ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, deliveryType: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_goods_type")}>
              <TextInput aria-label={t("jt_cost_goods_type")} value={profileDraft.goodsType ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, goodsType: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_send_province")}>
              <TextInput aria-label={t("jt_cost_send_province")} value={profileDraft.sendProvince ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, sendProvince: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_send_city")}>
              <TextInput aria-label={t("jt_cost_send_city")} value={profileDraft.sendCity ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, sendCity: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_send_area")}>
              <TextInput aria-label={t("jt_cost_send_area")} value={profileDraft.sendArea ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, sendArea: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_sender_name")}>
              <TextInput aria-label={t("jt_cost_sender_name")} value={profileDraft.senderName ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, senderName: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_sender_phone")}>
              <TextInput aria-label={t("jt_cost_sender_phone")} value={profileDraft.senderPhone ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, senderPhone: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_sender_address")}>
              <TextInput aria-label={t("jt_cost_sender_address")} value={profileDraft.senderAddress ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, senderAddress: event.target.value || undefined })} />
            </Field>
            <Field label={t("jt_cost_sender_postal_code")}>
              <TextInput aria-label={t("jt_cost_sender_postal_code")} value={profileDraft.senderPostalCode ?? ""} onChange={(event) => setProfileDraft({ ...profileDraft, senderPostalCode: event.target.value || undefined })} />
            </Field>
            {saveError ? <p role="alert" className="text-xs text-promo sm:col-span-2">{saveError}</p> : null}
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" disabled={saving}>{t(saving ? "jt_cost_saving" : "jt_cost_save")}</Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      <Dialog open={editingMapping !== undefined} onClose={closeMapping} title={t("jt_cost_mapping_edit")}>
        {mappingDraft ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveMapping(event)}>
            {([
              ["psgcProvince", "jt_cost_psgc_province"],
              ["psgcCity", "jt_cost_psgc_city"],
              ["psgcBarangay", "jt_cost_psgc_barangay"],
              ["jtProvince", "jt_cost_jt_province"],
              ["jtCity", "jt_cost_jt_city"],
              ["jtArea", "jt_cost_jt_area"],
            ] as const).map(([field, key]) => (
              <Field key={field} label={t(key)}>
                <TextInput
                  aria-label={t(key)}
                  value={mappingDraft[field]}
                  onChange={(event) => setMappingDraft({ ...mappingDraft, [field]: event.target.value })}
                />
              </Field>
            ))}
            <Field label={t("jt_cost_mapping_status")}>
              <Select
                aria-label={t("jt_cost_mapping_status")}
                value={mappingDraft.status}
                onChange={(event) => setMappingDraft({ ...mappingDraft, status: event.target.value as AdminJtAddressMappingInput["status"] })}
              >
                <option value="AUTO_VERIFIED">AUTO_VERIFIED</option>
                <option value="MANUAL_VERIFIED">MANUAL_VERIFIED</option>
                <option value="DISABLED">DISABLED</option>
              </Select>
            </Field>
            {saveError ? <p role="alert" className="text-xs text-promo sm:col-span-2">{saveError}</p> : null}
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" disabled={saving}>{t(saving ? "jt_cost_saving" : "jt_cost_save")}</Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
