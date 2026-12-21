"use client";

import { useEffect, useState, useRef } from "react";

const endpoints = [
  { endpoint: "GET /api/v1/users", status: "UP", latency: "42ms" },
  { endpoint: "POST /api/v1/auth/token", status: "UP", latency: "68ms" },
  { endpoint: "GET /api/v1/orders", status: "DEGRADED", latency: "840ms" },
  { endpoint: "GET /api/v1/payments/status", status: "UP", latency: "55ms" },
  { endpoint: "POST /api/v1/webhooks", status: "DOWN", latency: "Timeout" },
  { endpoint: "GET /api/v1/health", status: "UP", latency: "19ms" },
];

export function InfrastructureSection() {
  const [isVisible, setIsVisible] = useState(false);
  const [activeLocation, setActiveLocation] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setIsVisible(true);
      },
      { threshold: 0.1 }
    );

    if (sectionRef.current) observer.observe(sectionRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setActiveLocation((prev) => (prev + 1) % endpoints.length);
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  return (
    <section ref={sectionRef} className="relative py-24 lg:py-32 overflow-hidden">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-12">
        <div className="grid lg:grid-cols-2 gap-16 lg:gap-24 items-center">
          {/* Left: Content */}
          <div
            className={`transition-all duration-700 ${
              isVisible ? "opacity-100 translate-x-0" : "opacity-0 -translate-x-8"
            }`}
          >
            <span className="inline-flex items-center gap-3 text-sm font-mono text-muted-foreground mb-6">
              <span className="w-8 h-px bg-foreground/30" />
              Sample data
            </span>
            <h2 className="text-4xl lg:text-6xl font-display tracking-tight mb-8">
              Every endpoint,
              <br />
              at a glance.
            </h2>
            <p className="text-xl text-muted-foreground leading-relaxed mb-12">
              Monitor status, response latency, and endpoint health from a single 
              view so issues are easy to spot before they affect users.
            </p>

            {/* Stats */}
            <div className="grid grid-cols-3 gap-8">
              <div>
                <div className="text-4xl lg:text-5xl font-display mb-2">1 min</div>
                <div className="text-sm text-muted-foreground">Fastest interval</div>
              </div>
              <div>
                <div className="text-4xl lg:text-5xl font-display mb-2">3</div>
                <div className="text-sm text-muted-foreground">Status types</div>
              </div>
              <div>
                <div className="text-4xl lg:text-5xl font-display mb-2">30 days</div>
                <div className="text-sm text-muted-foreground">Check history</div>
              </div>
            </div>
          </div>

          {/* Right: Location list */}
          <div
            className={`transition-all duration-700 delay-200 ${
              isVisible ? "opacity-100 translate-x-0" : "opacity-0 translate-x-8"
            }`}
          >
            <div className="border border-foreground/10">
              {/* Header */}
              <div className="px-6 py-4 border-b border-foreground/10 flex items-center justify-between">
                <span className="text-sm font-mono text-muted-foreground">Sample endpoints</span>
                <span className="text-xs font-mono text-muted-foreground">
                  Sample data
                </span>
              </div>

              {/* Endpoints */}
              <div>
                {endpoints.map((item, index) => (
                  <div
                    key={item.endpoint}
                    className={`px-6 py-5 border-b border-foreground/5 last:border-b-0 flex items-center justify-between transition-all duration-300 ${
                      activeLocation === index ? "bg-foreground/[0.02]" : ""
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <span 
                        className={`w-2 h-2 rounded-full transition-colors duration-300 ${
                          activeLocation === index ? "bg-foreground" : "bg-foreground/20"
                        }`}
                      />
                      <div>
                        <div className="font-mono text-sm font-medium">{item.endpoint}</div>
                        <div className="text-sm text-muted-foreground">{item.status}</div>
                      </div>
                    </div>
                    <span className="font-mono text-sm text-muted-foreground">{item.latency}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
