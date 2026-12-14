import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/auth/session";
import { getCurrentTenantContractAcceptance, getOwnContractDetails } from "@/lib/data/franchisee-contract-acceptances";
import { getRequestLocale } from "@/lib/i18n/request-locale";
import { ContractNotice } from "../ContractNotice";
import { AccountForms } from "./AccountForms";
import { ContractAcceptanceForm } from "./ContractAcceptanceForm";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const session = await getSessionProfile();
  if (!session) redirect("/login");
  if (session.role !== "franchisee" || !session.tenant_id) redirect("/dashboard");
  const [details, locale, acceptance] = await Promise.all([getOwnContractDetails(session), getRequestLocale(), getCurrentTenantContractAcceptance(session.tenant_id)]);
  if (!details) redirect("/dashboard");
  const { tenant, bank, party } = details;
  const canAccept = Boolean(party.legalEntityName && party.taxId && party.registeredAddress && party.accountHolderName && party.iban && party.representativeName && party.representativeEmail);
  return (
    <div>
      <header className="mb-6"><h1 className="font-display text-3xl font-bold text-cocoa">{locale === "es" ? "Empresa y pagos" : "Company & payouts"}</h1><p className="mt-1 text-sm text-taupe">{tenant.name}</p></header>
      <div className="space-y-6">
        <ContractNotice locale={locale} acceptanceId={acceptance?.id} />
        <div id="details"><AccountForms tenant={tenant} bank={bank} locale={locale} /></div>
        <ContractAcceptanceForm party={acceptance?.canonical_source?.manager ?? party} acceptance={acceptance ? { id: acceptance.id, accepted_at: acceptance.accepted_at } : null} canAccept={canAccept} needsInstallationAddress={!party.installationAddress} />
      </div>
    </div>
  );
}
