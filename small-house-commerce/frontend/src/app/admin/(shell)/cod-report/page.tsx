"use client";

import { PageHeader } from "@/components/admin/PageHeader";
import { useAdminI18n } from "@/lib/admin-i18n";
import { CodWeeklyReportView } from "@/components/admin/cod-report/CodWeeklyReportView";

export default function CodWeeklyReportPage() {
  const { t } = useAdminI18n();

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 md:px-8">
      <PageHeader
        title={t("cod_report_title")}
        subtitle={t("cod_report_subtitle")}
      />
      <div className="mt-5">
        <CodWeeklyReportView />
      </div>
    </div>
  );
}
