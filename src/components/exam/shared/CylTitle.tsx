import React from "react";
import { IconArrowsExchange, IconRefresh } from "@tabler/icons-react";
import { cn } from "@/utils/tailwind";
import { useHelperTabIndex } from "@/lib/order-tab-stops";

interface CylTitleProps {
    onTranspose?: () => void;
    className?: string;
    disabled?: boolean;
}

export function CylTitle({ onTranspose, className, disabled }: CylTitleProps) {
    const tabIndex = useHelperTabIndex();
    return (
        <div className={cn("flex items-center justify-center gap-1 group/cyl h-4", className)}>
            <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                CYL
            </span>
            {onTranspose && (
                <button
                    type="button"
                    tabIndex={tabIndex}
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onTranspose();
                    }}
                    disabled={disabled}
                    className={cn(
                        "p-0.5 rounded-sm hover:bg-accent text-muted-foreground/50 hover:text-primary transition-all flex items-center justify-center",
                        disabled && "cursor-not-allowed opacity-50"
                    )}
                    title="Transpose Sign (Sph/Cyl/Ax)"
                >
                    <IconRefresh size={10} stroke={2.5} />
                </button>
            )}
        </div>
    );
}
