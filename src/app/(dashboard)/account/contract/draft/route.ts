import { getSessionProfile } from "@/lib/auth/session";
import { getOwnContractDetails } from "@/lib/data/franchisee-contract-acceptances";
import { createContractDraftPdf } from "@/lib/franchisee-onboarding-pdf";

export async function GET() {
  const session = await getSessionProfile();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const details = await getOwnContractDetails(session);
  if (!details) return new Response("Forbidden", { status: 403 });

  const bytes = await createContractDraftPdf(details.party);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="contrato-softlife-borrador.pdf"',
      "Cache-Control": "private, no-store",
    },
  });
}
