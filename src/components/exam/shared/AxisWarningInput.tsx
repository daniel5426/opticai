import React from "react";
import { useTranslation } from "react-i18next";
import { IconRefresh } from "@tabler/icons-react";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useUser } from "@/contexts/UserContext";
import { cn } from "@/utils/tailwind";
import { getCylNotation, getCylStartValue, getRequiredCylSign, type CylSignRule } from "@/utils/optometry-utils";

interface AxisWarningInputProps extends Omit<React.ComponentProps<typeof Input>, "onChange" | "onInput" | "onBlur"> {
    eye: "R" | "L";
    field: "cyl" | "ax";
    missingAxis: boolean;
    missingCyl: boolean;
    isEditing: boolean;
    onValueChange: (eye: "R" | "L", field: "cyl" | "ax", value: string) => void;
    onBlur?: (eye: "R" | "L", field: "cyl" | "ax", value: string) => void;
    onNativeBlur?: React.FocusEventHandler<HTMLInputElement>;
    /** Transposes this eye; offered in a CYL field whose sign is not the one in the user's settings. */
    onTransposeEye?: (eye: "R" | "L") => void;
    cylSignRule?: CylSignRule;
}

const toNumber = (value: unknown) => (value === "" || value == null ? NaN : Number(value));

/**
 * Keeps the arrows of a CYL field from crossing 0 into the other sign. The field writes a step and announces it with a
 * plain input event, while typing arrives as an InputEvent and is never changed here.
 */
function useCylStepStop(requiredSign: "minus" | "plus" | null, value: unknown, step: unknown) {
    const wrapperRef = React.useRef<HTMLDivElement>(null);
    const lastNumber = React.useRef(toNumber(value));
    React.useEffect(() => {
        lastNumber.current = toNumber(value);
    }, [value]);

    React.useEffect(() => {
        const wrapper = wrapperRef.current;
        if (!wrapper || !requiredSign) return;
        const direction = requiredSign === "minus" ? -1 : 1;
        const stopAtZero = (event: Event) => {
            const input = event.target as HTMLInputElement;
            const crossed = lastNumber.current * direction >= 0 && toNumber(input.value) * direction < 0;
            if (crossed && !(event instanceof InputEvent)) {
                input.value = (0).toFixed(String(step ?? "").split(".")[1]?.length ?? 0);
            }
            lastNumber.current = toNumber(input.value);
        };
        // Capturing on the wrapper runs before the field's own handlers read the value.
        wrapper.addEventListener("input", stopAtZero, true);
        return () => wrapper.removeEventListener("input", stopAtZero, true);
    }, [requiredSign, step]);

    return wrapperRef;
}

export const AxisWarningInput = React.memo(function AxisWarningInput({
    eye,
    field,
    missingAxis,
    missingCyl,
    isEditing,
    onValueChange,
    onBlur,
    onNativeBlur,
    onTransposeEye,
    cylSignRule,
    className,
    value,
    ...props
}: AxisWarningInputProps) {
    const { t, i18n } = useTranslation();
    const { currentUser } = useUser();
    const [focused, setFocused] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const requiredSign = field === "cyl" ? getRequiredCylSign(currentUser?.cyl_format, cylSignRule) : null;
    const wrapperRef = useCylStepStop(requiredSign, value, props.step);
    const sign = getCylNotation(value as string | number | undefined);
    const wrongSign = isEditing && requiredSign !== null && sign !== "neutral" && sign !== requiredSign;

    const showWarning = (field === "ax" && missingAxis) || (field === "cyl" && missingCyl);
    const axisWarningMessage = showWarning ? (field === "ax" ? "חסר Axis" : "חסר Cyl") : null;
    const warningMessage = props.warningMessage ?? axisWarningMessage;
    const ariaInvalid = props["aria-invalid"] || showWarning || wrongSign ? true : undefined;

    return (
        <div ref={wrapperRef} className="relative" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
            <Input
                {...(() => {
                    const {
                        defaultValue: _,
                        warningMessage: __,
                        "aria-invalid": ___,
                        ...rest
                    } = props as any;
                    return rest;
                })()}
                type="number"
                emptyStepValue={field === "cyl" ? getCylStartValue(currentUser?.cyl_format) : undefined}
                value={value}
                aria-invalid={ariaInvalid}
                warningMessage={warningMessage}
                data-clinical-nav-item="true"
                data-clinical-nav-kind="number"
                data-clinical-nav-step={props.step?.toString()}
                onChange={(e) => onValueChange(eye, field, e.target.value)}
                onInput={(e) => onValueChange(eye, field, e.currentTarget.value)}
                onBlur={(e) => {
                    onBlur?.(eye, field, e.target.value);
                    onNativeBlur?.(e);
                }}
                disabled={!isEditing}
                className={cn(
                    "h-8 text-xs disabled:opacity-100 disabled:cursor-default",
                    className
                )}
            />
            {wrongSign && (
                <Tooltip open={focused || hovered} onOpenChange={setHovered}>
                    <TooltipTrigger asChild>
                        <button
                            type="button"
                            tabIndex={-1}
                            aria-label={t("examCylTransposeEye")}
                            // On the corner, so it never covers the sign it is about.
                            className="border-destructive text-destructive bg-card hover:bg-accent absolute -bottom-2 -left-2 z-30 flex h-4 w-4 items-center justify-center rounded-full border"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onTransposeEye?.(eye)}
                        >
                            <IconRefresh size={10} stroke={2.5} aria-hidden="true" />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" dir={i18n.dir()} className="max-w-64 text-center">
                        {t(sign === "plus" ? "examCylPlusWarning" : "examCylMinusWarning")}
                    </TooltipContent>
                </Tooltip>
            )}
        </div>
    );
});
