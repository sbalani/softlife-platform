import Link from "next/link";
import type { Locale } from "@/lib/i18n/locale";

export function ContractNotice({ locale, acceptanceId }: { locale: Locale; acceptanceId?: string }) {
  const es = locale === "es";
  const title = acceptanceId
    ? (es ? "Contrato aceptado" : "Contract accepted")
    : (es ? "Contrato pendiente de firma" : "Contract awaiting signature");
  const action = acceptanceId
    ? (es ? "Ver contrato" : "View contract")
    : (es ? "Revisar y firmar contrato" : "Review and sign contract");
  return (
    <section className={`flex flex-wrap items-center gap-4 rounded-2xl border p-5 text-sm text-cocoa ${acceptanceId ? "border-sage/30 bg-sage/10" : "border-warning/40 bg-warning/10"}`}>
      <div className="min-w-0 flex-auto">
        <h2 className="font-display text-lg font-bold">{title}</h2>
        {!acceptanceId && <p className="mt-1">{es ? "Para recibir pagos, debes aceptar el contrato vigente." : "Accept the current contract to receive payouts."}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
        <Link href="/account#contract" className="rounded-lg bg-cocoa px-4 py-3 text-white">{action}</Link>
        {acceptanceId ? (
          <a href={`/account/contract/${acceptanceId}/pdf`} download className="py-2 underline">{es ? "Descargar PDF verificado" : "Download verified PDF"}</a>
        ) : (
          <a href="/account/contract/draft" download className="py-2 underline">{es ? "Descargar borrador PDF" : "Download draft PDF"}</a>
        )}
      </div>
    </section>
  );
}
