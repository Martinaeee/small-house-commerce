"use client";

import { PageHeader } from "@/components/admin/PageHeader";
import { CargoOrdersView } from "@/components/admin/cargo-orders/CargoOrdersView";
import { useAdminI18n } from "@/lib/admin-i18n";

export default function CargoOrdersPage() {
  const { t } = useAdminI18n();

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 md:px-8">
      <PageHeader
        title={t("cargo_orders_title")}
        subtitle={t("cargo_orders_subtitle")}
      />
      <div className="mt-5">
        <CargoOrdersView />
      </div>
    </div>
  );
}
