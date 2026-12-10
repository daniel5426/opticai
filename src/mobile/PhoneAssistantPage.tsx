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
    <div dir={direction} className="flex min-h-0 flex-1 flex-col">
      <div className="bg-background/90 border-border/60 flex min-h-12 shrink-0 items-center justify-between gap-2 border-b px-4 pb-1">
        <h1 className="truncate text-base font-medium">{t("smartAssistant")}</h1>
        <AgentChatActions compact />
      </div>
      <div ref={agent.setFullPageHost} id="agent-full-host" className="flex min-h-0 flex-1 flex-col" />
    </div>
  );
}
