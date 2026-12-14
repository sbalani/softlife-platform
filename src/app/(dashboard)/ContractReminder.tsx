"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type { Locale } from "@/lib/i18n/locale";
import { ContractNotice } from "./ContractNotice";

export function ContractReminder({ locale }: { locale: Locale }) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);

  // The shared layout stays mounted across navigation. Prompt only on entry.
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  if (pathname === "/account") return null;
  return (
    <>
      {pathname !== "/payouts" && <div className="mb-5"><ContractNotice locale={locale} /></div>}
      <dialog ref={dialog} aria-label={locale === "es" ? "Contrato pendiente de firma" : "Contract awaiting signature"}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-4 shadow-xl backdrop:bg-black/50">
        <ContractNotice locale={locale} />
        <form method="dialog" className="mt-2 text-right">
          <button className="px-3 py-2 text-sm font-semibold text-cocoa">{locale === "es" ? "Más tarde" : "Remind me later"}</button>
        </form>
      </dialog>
    </>
  );
}
