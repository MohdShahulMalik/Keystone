"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import logo from "@/app/logo.webp";

const iconProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  viewBox: "0 0 24 24",
  "aria-hidden": true,
} as const;

const links: Array<{
  href: string;
  label: string;
  shortLabel: string;
  icon: ReactNode;
}> = [
  {
    href: "/job",
    label: "Job stats",
    shortLabel: "Stats",
    icon: (
      <svg {...iconProps} aria-hidden="true" className="h-[22px] w-[22px]">
        <path d="M3 3v18h18" />
        <path d="M8 17v-6M13 17V7M18 17v-3" />
      </svg>
    ),
  },
  {
    href: "/listings",
    label: "Job Listings",
    shortLabel: "Listings",
    icon: (
      <svg {...iconProps} aria-hidden="true" className="h-[22px] w-[22px]">
        <rect x="2" y="7" width="20" height="14" rx="2" />
        <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
        <path d="M2 13h20" />
      </svg>
    ),
  },
  {
    href: "/research/job",
    label: "Job research",
    shortLabel: "Job research",
    icon: (
      <svg {...iconProps} aria-hidden="true" className="h-[22px] w-[22px]">
        <circle cx="11" cy="11" r="7" />
        <path d="m21 21-4.3-4.3" />
      </svg>
    ),
  },
  {
    href: "/dsa",
    label: "DSA practice",
    shortLabel: "Practice",
    icon: (
      <svg {...iconProps} aria-hidden="true" className="h-[22px] w-[22px]">
        <path d="m8 6-5 6 5 6M16 6l5 6-5 6" />
      </svg>
    ),
  },
  {
    href: "/research/dsa",
    label: "DSA research",
    shortLabel: "DSA research",
    icon: (
      <svg {...iconProps} aria-hidden="true" className="h-[22px] w-[22px]">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
];

export function TopNav() {
  const pathname = usePathname();

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      {/* Desktop top header (lg and up). */}
      <header className="sticky top-0 z-20 hidden border-b-2 border-stroke bg-surface-900/90 backdrop-blur lg:block">
        <nav
          className="mx-auto flex h-16 max-w-6xl items-center px-8"
          aria-label="Primary"
        >
          <Link
            href="/"
            className="mr-5 flex shrink-0 items-center gap-2.5 text-base font-semibold tracking-tight text-foreground-900"
          >
            <span className="flex h-9 w-9 items-center justify-center overflow-hidden">
              <Image
                src={logo}
                alt="Keystone"
                sizes="36px"
                className="h-full w-full object-contain"
              />
            </span>
            Keystone
          </Link>
          <div className="ml-auto flex items-center gap-2">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? "page" : undefined}
                className={`inline-flex min-h-[44px] items-center whitespace-nowrap rounded-lg px-4 py-2 text-[0.95rem] font-medium transition-colors ${
                  isActive(link.href)
                    ? "bg-secondary text-foreground-900 ring-1 ring-inset ring-accent/30"
                    : "text-foreground-600 hover:bg-surface-800 hover:text-foreground-900"
                }`}
              >
                {link.label}
              </Link>
            ))}
          </div>
        </nav>
      </header>

      {/* Mobile/tablet bottom tab bar: no logo, five equal thumb targets. */}
      <nav
        className="fixed inset-x-0 bottom-0 z-20 border-t-2 border-stroke bg-surface-900/90 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        aria-label="Primary"
      >
        <div className="mx-auto flex max-w-xl">
          {links.map((link) => {
            const active = isActive(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-label={link.label}
                aria-current={active ? "page" : undefined}
                title={link.label}
                className={`relative flex min-w-0 flex-1 touch-manipulation flex-col items-center gap-1 px-1 pt-2.5 pb-2 transition-colors ${
                  active
                    ? "text-accent"
                    : "text-foreground-600 hover:text-foreground-900"
                }`}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-accent"
                  />
                ) : null}
                {link.icon}
                <span
                  className={`max-w-full truncate text-[10px] leading-none min-[400px]:text-[11px] ${
                    active ? "font-semibold text-foreground-900" : "font-medium"
                  }`}
                >
                  {link.shortLabel}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
