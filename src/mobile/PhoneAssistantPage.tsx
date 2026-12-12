import React from "react";
import { useTranslation } from "react-i18next";
import { Bot } from "lucide-react";
import { AgentChatActions } from "@/components/agent/AgentChatActions";
import { usePrysmAgent } from "@/contexts/PrysmAgentContext";
import { useAppLocale } from "@/localization/use-app-locale";

/** The same assistant and conversations as on the desktop, filling the phone. */
export default function PhoneAssistantPage() {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const agent = usePrysmAgent();

  if (!agent?.available && !agent?.pending) {
    return (
      <div dir={direction} className="m-auto max-w-xs p-8 text-center">
        <Bot className="text-muted-foreground mx-auto mb-3 size-10" aria-hidden="true" />
        <p className="text-muted-foreground text-base">{t("mobile.assistantUnavailable")}</p>
      </div>
    );
  }
  return (
    <div dir={direction} data-phone-assistant className="relative flex min-h-0 flex-1 flex-col">
      {/* A glass bar floating on the assistant's background, instead of a white header row. */}
      <div className="absolute inset-x-3 top-2 z-10 flex min-h-11 items-center justify-between gap-2 rounded-full border border-white/60 bg-white/55 ps-4 pe-1.5 shadow-[0_4px_20px_rgb(40_50_80/0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/50">
        <h1 className="truncate text-base font-semibold">{t("smartAssistant")}</h1>
        <AgentChatActions compact />
      </div>
      <div ref={agent.setFullPageHost} id="agent-full-host" className="flex min-h-0 flex-1 flex-col" />
    </div>
  );
}
