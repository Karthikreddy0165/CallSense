"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  PhoneCall,
  AudioLines,
  GitCompare,
  MessageSquareWarning,
  History,
  Activity,
} from "lucide-react";
import { getHealth } from "@/lib/api";
import type { HealthStatus } from "@/types/callsense";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/voice-agent", label: "Voice Agent", icon: PhoneCall },
  { href: "/audio-analysis", label: "Audio Analysis", icon: AudioLines },
  { href: "/ab-comparison", label: "A/B Comparison", icon: GitCompare },
  { href: "/annotations", label: "Annotations", icon: MessageSquareWarning },
  { href: "/history", label: "Evaluation History", icon: History },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let mounted = true;
    getHealth()
      .then((h) => {
        if (mounted) {
          setHealth(h);
          setOffline(false);
        }
      })
      .catch(() => {
        if (mounted) setOffline(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <aside className="w-full lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between">
      <div>
        <div className="px-5 py-5 border-b border-slate-200 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-md bg-blue-600 text-white flex items-center justify-center">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <div className="text-base font-semibold tracking-tight text-slate-900">
              callsense
            </div>
            <div className="text-xs text-slate-500">
              Voice AI & Speech QA
            </div>
          </div>
        </div>

        <nav className="p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? "bg-blue-50 text-blue-700 border border-blue-200"
                    : "text-slate-700 hover:bg-slate-50 hover:text-slate-900 border border-transparent"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? "text-blue-600" : "text-slate-400"
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="hidden lg:block p-4 border-t border-slate-200 text-xs space-y-2">
        <div className="font-medium text-slate-700">System Services</div>
        {offline ? (
          <div className="text-red-600">Backend API unreachable</div>
        ) : health ? (
          <div className="space-y-1 text-slate-600">
            <div className="flex items-center justify-between">
              <span>Acoustic Engine</span>
              <span className="text-emerald-700 font-medium">Ready</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Sarvam Speech</span>
              <span
                className={
                  health.external_services.sarvam_asr.configured
                    ? "text-emerald-700 font-medium"
                    : "text-amber-700 font-medium"
                }
              >
                {health.external_services.sarvam_asr.configured
                  ? "Configured"
                  : "Key Missing"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Agent LLM</span>
              <span
                className={
                  health.external_services.llm.configured
                    ? "text-emerald-700 font-medium"
                    : "text-slate-500 font-medium"
                }
              >
                {health.external_services.llm.configured
                  ? health.external_services.llm.active_provider
                  : "Rule Fallback"}
              </span>
            </div>
          </div>
        ) : (
          <div className="text-slate-400">Checking status...</div>
        )}
      </div>
    </aside>
  );
}
