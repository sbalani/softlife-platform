import { cache } from "react";
import type { SessionProfile } from "@/lib/auth/session";
import { createServiceClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { FRANCHISEE_CONTRACT_VERSION, type ContractPartyValues } from "@/lib/franchisee-onboarding-contract";
import type { TenantContractAcceptancePayload } from "@/lib/franchisee-contract-acceptance";
import { getTenantBankDetails, getTenantById, getTenantContractInstallationAddress, tenantPostalAddress } from "./franchisees";

export type FranchiseeContractAcceptance = {
  id: string;
  tenant_id: string;
  profile_id: string;
  accepted_at: string;
  contract_version: string;
  pdf_storage_path: string;
  pdf_sha256: string;
  canonical_source?: TenantContractAcceptancePayload;
};

const SELECT = "id,tenant_id,profile_id,accepted_at,contract_version,pdf_storage_path,pdf_sha256";

// The dashboard and Pagos need only the current status, never the signed evidence.
export const getTenantContractStatus = cache(async (tenantId: string) => {
  const { data, error } = await (await createServiceClient()).from("franchisee_contract_acceptances")
    .select("id,tenant_id").eq("tenant_id", tenantId).eq("contract_version", FRANCHISEE_CONTRACT_VERSION).maybeSingle();
  if (error) throw error;
  return data as { id: string; tenant_id: string } | null;
});

export async function getOwnContractDetails(session: SessionProfile) {
  if (session.role !== "franchisee" || !session.tenant_id) return null;
  const [tenant, bank] = await Promise.all([getTenantById(session.tenant_id), getTenantBankDetails(session.tenant_id)]);
  if (!tenant || tenant.kind !== "franchisee") return null;
  const party: ContractPartyValues = {
    representativeName: session.full_name ?? "",
    representativeEmail: session.email ?? "",
    representativePhone: "",
    representativeTitle: "",
    legalEntityName: tenant.company_name ?? "",
    taxId: tenant.tax_id ?? "",
    registeredAddress: tenantPostalAddress(tenant) ?? "",
    tradeName: tenant.name === tenant.company_name ? null : tenant.name,
    installationAddress: await getTenantContractInstallationAddress(tenant) ?? "",
    accountHolderName: bank?.account_holder_name ?? null,
    iban: bank?.iban ?? null,
    bicSwift: bank?.bic_swift ?? null,
    bankDetailsDeferred: false,
  };
  return { tenant, bank, party };
}

export async function getCurrentTenantContractAcceptance(tenantId: string): Promise<FranchiseeContractAcceptance | null> {
  if (!isSupabaseConfigured()) return null;
  const { data, error } = await (await createServiceClient()).from("franchisee_contract_acceptances")
    .select(`${SELECT},canonical_source`).eq("tenant_id", tenantId).eq("contract_version", FRANCHISEE_CONTRACT_VERSION).maybeSingle();
  if (error) throw error;
  return data as FranchiseeContractAcceptance | null;
}

export async function getCurrentContractAcceptances(tenantIds: string[]): Promise<FranchiseeContractAcceptance[]> {
  if (!isSupabaseConfigured() || tenantIds.length === 0) return [];
  const { data, error } = await (await createServiceClient()).from("franchisee_contract_acceptances")
    .select(SELECT).eq("contract_version", FRANCHISEE_CONTRACT_VERSION).in("tenant_id", tenantIds);
  if (error) throw error;
  return (data as FranchiseeContractAcceptance[]) ?? [];
}
