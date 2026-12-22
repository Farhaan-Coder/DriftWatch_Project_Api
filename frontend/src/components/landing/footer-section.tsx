"use client";

import { AnimatedWave } from "./animated-wave";
import { DriftWatchLogo } from "@/components/ui/driftwatch-logo";

const footerLinks = {
  Navigation: [
    { name: "Features", href: "#features" },
    { name: "How it works", href: "#how-it-works" },
    { name: "API docs", href: "#developers" },
    { name: "Sign in", href: "/login" },
  ],
};

export function FooterSection() {
  return (
    <footer className="relative border-t border-foreground/10">
      {/* Animated wave background */}
      <div className="absolute inset-0 h-64 opacity-20 pointer-events-none overflow-hidden">
        <AnimatedWave />
      </div>
      
      <div className="relative z-10 max-w-[1400px] mx-auto px-6 lg:px-12">
        {/* Main Footer */}
        <div className="py-16 lg:py-24">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-12 lg:gap-8">
            {/* Brand Column */}
            <div className="md:col-span-3">
              <a href="#" className="inline-flex items-center gap-2 mb-6">
                <DriftWatchLogo markSize={28} textClassName="text-2xl" />
              </a>

              <p className="text-muted-foreground leading-relaxed max-w-sm">
                API monitoring platform that checks uptime, response time, and response structure.
              </p>
            </div>

            {/* Link Columns */}
            {Object.entries(footerLinks).map(([title, links]) => (
              <div key={title}>
                <h3 className="text-sm font-medium mb-6">{title}</h3>
                <ul className="space-y-4">
                  {links.map((link) => (
                    <li key={link.name}>
                      <a
                        href={link.href}
                        className="text-sm text-muted-foreground hover:text-foreground transition-colors inline-flex items-center gap-2"
                      >
                        {link.name}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="py-8 border-t border-foreground/10 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            DriftWatch
          </p>
        </div>
      </div>
    </footer>
  );
}
