"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { SignOutButton } from "./SignOutButton";
import { MobileBuildAlert, type MobileBuildAlertData } from "./MobileBuildAlert";
import { canAccessWebPath } from "@/lib/auth/web-authorization";
import { LanguageSelector } from "@/components/LanguageSelector";
import type { Locale } from "@/lib/i18n/locale";
import { PayoutReadinessAlert } from "./PayoutReadinessAlert";

type Role = "admin" | "operator" | "franchisee";
const NAV: { label: string; href?: string; soon?: boolean; adminOnly?: boolean; franchiseeOnly?: boolean; mobileOnly?: boolean; icon: ReactNode }[] = [
  { label: "Dashboard", href: "/dashboard", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 13h6V4H4zM14 20h6v-9h-6zM14 8h6V4h-6zM4 20h6v-3H4z"/></svg> },
  { label: "Machines", href: "/machines", icon: <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M9 16h6"/></svg> },
  { label: "Action Report", href: "/refills", icon: <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8"><path d="M12 2v13M8 6l4-4 4 4"/><path d="M4 14a8 8 0 0016 0"/></svg> },
  { label: "Orders", href: "/orders", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 6h15l-1.5 9h-12z"/><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/></svg> },
  { label: "Analytics", href: "/analytics", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 3v18h18"/><path d="M7 14l4-4 4 4 5-5"/></svg> },
  { label: "Payouts", href: "/payouts", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/></svg> },
  { label: "Alerts", href: "/alerts", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3l9 16H3z"/><path d="M12 10v4"/></svg> },
  { label: "Incidents", href: "/incidents", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg> },
  { label: "Temperatures", href: "/temperatures", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M14 14V5a2 2 0 10-4 0v9a4 4 0 104 0z"/></svg> },
  { label: "Remote control", href: "/remote-control", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M8 5a7 7 0 108 0"/><path d="M12 2v8"/></svg> },
  { label: "Ingredients", href: "/products", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/></svg> },
  { label: "Allergens", href: "/allergens", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 2L2 22h20L12 2z"/><path d="M12 9v5"/><circle cx="12" cy="17" r=".5" fill="currentColor"/></svg> },
  { label: "Inventory", href: "/inventory", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16v13H4z"/><path d="M9 7V4h6v3"/></svg> },
  { label: "Lot Audit", href: "/lot-audit", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg> },
  { label: "Change Log", href: "/change-log", adminOnly: true, icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg> },
  { label: "Transfers", href: "/transfers", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 9h13M14 5l4 4-4 4M21 15H8M10 19l-4-4 4-4"/></svg> },
  { label: "Franchisees", href: "/franchisees", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0114 0"/></svg> },
  { label: "Company & payouts", href: "/account", franchiseeOnly: true, icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 10h18M5 6h14l2 4H3zM5 10v9h14v-9M9 14h6"/></svg> },
  { label: "Promotions", href: "/coupons", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg> },
  { label: "App download", href: "/downloads", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 20h16"/></svg> },
  { label: "Advertising", href: "/advertising", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/></svg> },
  { label: "Odoo", href: "/odoo", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M17.5 14v7"/></svg> },
  { label: "Users", href: "/users", adminOnly: true, icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0"/><path d="M17 5.5a3.5 3.5 0 010 7M22 20a6 6 0 00-4.5-8.5"/></svg> },
  { label: "Route planner", href: "/route-planner", adminOnly: true, icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 6h4a3 3 0 010 6H9a3 3 0 000 6h7"/></svg> },
  { label: "Settings", href: "/settings", icon: <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 00-.1-1l2-1.6-2-3.4-2.4 1a7 7 0 00-1.7-1L14.5 2h-5l-.3 2.5a7 7 0 00-1.7 1l-2.4-1-2 3.4 2 1.6a7 7 0 000 2l-2 1.6 2 3.4 2.4-1a7 7 0 001.7 1l.3 2.5h5l.3-2.5a7 7 0 001.7-1l2.4 1 2-3.4-2-1.6a7 7 0 00.1-1z"/></svg> },
];

type Profile = { role: Role; email: string | null; fullName: string | null };

const SPANISH: Record<string, string> = {
  Dashboard: "Resumen", Machines: "Máquinas", "Action Report": "Informe de acción", Orders: "Pedidos", Analytics: "Analítica", Payouts: "Pagos", Alerts: "Alertas", Incidents: "Incidencias", Temperatures: "Temperaturas", "Remote control": "Control remoto", Ingredients: "Ingredientes", Allergens: "Alérgenos", Inventory: "Inventario", "Lot Audit": "Auditoría de lotes", "Change Log": "Registro de cambios", Transfers: "Transferencias", Franchisees: "Franquiciados", "Company & payouts": "Empresa y pagos", Promotions: "Promociones", "App download": "Descargar app", Advertising: "Publicidad", Users: "Usuarios", "Route planner": "Planificador de rutas", Settings: "Configuración",
};

function translated(value: string, locale: Locale) {
  return locale === "es" ? SPANISH[value] ?? value : value;
}

function TopBar({ onMenuClick, profile, hasUpdate, unreadNotifications, locale }: { onMenuClick: () => void; profile: Profile; hasUpdate: boolean; unreadNotifications: number; locale: Locale }) {
  const displayName = profile.fullName || profile.email || (locale === "es" ? "Sesión iniciada" : "Signed in");
  const initial = displayName[0]?.toUpperCase() ?? "?";
  return (
    <header className="flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-3 sm:justify-end sm:gap-5 sm:px-6">
      <button
        title={locale === "es" ? "Abrir menú" : "Open menu"}
        onClick={onMenuClick}
        className="text-taupe hover:text-cocoa md:hidden"
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      </button>
      <div className="flex items-center gap-3 sm:gap-5">
        <Link href={profile.role === "operator" ? "/alerts" : "/notifications"} title={locale === "es" ? "Notificaciones" : "Notifications"} className="relative text-taupe hover:text-cocoa">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 8a6 6 0 1112 0c0 7 3 7 3 9H3c0-2 3-2 3-9z"/><path d="M10 21a2 2 0 004 0"/></svg>
          {unreadNotifications > 0 ? <span className="absolute -right-2.5 -top-2.5 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-4 text-white">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span> : hasUpdate && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-danger" />}
        </Link>
        <LanguageSelector locale={locale} compact />
        <SignOutButton title={locale === "es" ? "Cerrar sesión" : "Sign out"} />
        <div className="flex items-center gap-3 border-l border-line pl-3 sm:pl-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-terracotta font-display text-sm font-bold text-white">
            {initial}
          </div>
          <div className="hidden leading-tight sm:block">
            <div className="text-sm font-bold text-cocoa">{displayName}</div>
            <div className="text-[11px] capitalize text-taupe">{locale === "es" ? ({ admin: "administrador", operator: "operador", franchisee: "franquiciado" } as const)[profile.role] : profile.role}</div>
          </div>
        </div>
      </div>
    </header>
  );
}

function SidebarContent({ onNavigate, role, mobile, locale }: { onNavigate: () => void; role: Role; mobile: boolean; locale: Locale }) {
  const roleNav = NAV.filter((item) => item.href && canAccessWebPath(role, item.href) && (!item.franchiseeOnly || role === "franchisee"));
  const visibleNav = roleNav.filter((item) => mobile || !item.mobileOnly);
  return (
    <>
      <div className="flex items-center gap-3 px-6 py-5">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-terracotta text-white font-display text-xl font-bold">
          S
        </div>
        <div className="leading-tight">
          <div className="font-display text-lg font-bold text-cocoa">SoftLife</div>
          <div className="text-[11px] uppercase tracking-wider text-taupe">Platform</div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
        {visibleNav.map((item) =>
          item.href ? (
            <Link
              key={item.label}
              href={item.href}
              onClick={onNavigate}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-cocoa transition hover:bg-cream"
            >
              <span className="text-terracotta">{item.icon}</span>
              {translated(item.label, locale)}
            </Link>
          ) : (
            <div
              key={item.label}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-taupe/70"
            >
              <span>{item.icon}</span>
              {translated(item.label, locale)}
              <span className="ml-auto rounded-full bg-cream px-2 py-0.5 text-[10px] font-bold uppercase text-taupe">
                 {locale === "es" ? "pronto" : "soon"}
              </span>
            </div>
          ),
        )}
      </nav>

      <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-4 text-xs text-taupe">
        <span>SoftLife Platform · v0.3</span>
        <Link href={locale === "es" ? "/privacy" : "/privacy/en"} className="font-semibold hover:text-terracotta hover:underline">{locale === "es" ? "Privacidad" : "Privacy"}</Link>
      </div>
    </>
  );
}

export function DashboardShell({ children, profile, mobileBuildUpdate, payoutMissing, unreadNotifications, locale }: { children: ReactNode; profile: Profile; mobileBuildUpdate: MobileBuildAlertData | null; payoutMissing: ("company" | "tax" | "bank")[]; unreadNotifications: number; locale: Locale }) {
  const [navOpen, setNavOpen] = useState(false);

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-sand/60 md:flex">
        <SidebarContent onNavigate={() => {}} role={profile.role} mobile={false} locale={locale} />
      </aside>

      {/* Mobile drawer */}
      {navOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[80vw] flex-col bg-sand shadow-xl">
            <SidebarContent onNavigate={() => setNavOpen(false)} role={profile.role} mobile locale={locale} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenuClick={() => setNavOpen(true)} profile={profile} hasUpdate={!!mobileBuildUpdate} unreadNotifications={unreadNotifications} locale={locale} />
        <main className="min-w-0 flex-1 overflow-x-hidden">
          <div className="mx-auto max-w-7xl min-w-0 px-4 py-6 sm:px-6 sm:py-8">{mobileBuildUpdate && <MobileBuildAlert build={mobileBuildUpdate} />}{payoutMissing.length > 0 && <PayoutReadinessAlert missing={payoutMissing} locale={locale} />}{children}</div>
        </main>
      </div>
    </div>
  );
}
